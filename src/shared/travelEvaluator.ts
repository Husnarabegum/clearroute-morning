import {
  ASSUMED_MOTORIZED_SPEED_KM_PER_HOUR,
  PM25_ACTIVE_COMMUTE_CAP_UG_M3,
  PM25_SENSITIVE_ACTIVE_CAP_UG_M3,
  PM25_VERY_UNHEALTHY_THRESHOLD_UG_M3,
  SOLO_CAR_EMISSION_KG_PER_KM,
  TRAVEL_MODE_ORDER,
  TRAVEL_MODE_SPECS,
  US_AQI_ACTIVE_COMMUTE_CAP,
  US_AQI_SENSITIVE_ACTIVE_CAP,
  convertCurrencyToInr,
  formatCurrencyFromInr
} from './constants.js';
import type {
  ConstraintConflictOption,
  HouseholdInput,
  TravelConstraintChecks,
  TravelModeId,
  TravelOptionEvaluation
} from './types.js';
import { formatMinutesToTime, parseTimeToMinutes } from './validation.js';

export function computeAvailableWindowMinutes(
  earliestReadyTime: string,
  schoolStartTime: string
): number {
  return parseTimeToMinutes(schoolStartTime) - parseTimeToMinutes(earliestReadyTime);
}

/**
 * Shared constraint evaluator for any travel mode. All availability, budget, timing,
 * and smog-safety limits live here so variants follow one deterministic code path.
 */
export function checkTravelConstraints(
  modeId: TravelModeId,
  input: HouseholdInput,
  availableWindowMinutes: number,
  pm25UgM3: number,
  usAqi?: number
): TravelOptionEvaluation {
  const spec = TRAVEL_MODE_SPECS[modeId];
  const available = input.travelOptions[modeId];
  const dailyBudgetInr = convertCurrencyToInr(
    input.dailyBudget,
    input.budgetCurrency
  );
  const schoolStartMins = parseTimeToMinutes(input.schoolStartTime);

  const requiredMinutes =
    Math.round(input.commuteDurationMinutes * spec.durationMultiplier) +
    spec.boardingBufferMinutes;

  const estimatedOneWayDistanceKm =
    (input.commuteDurationMinutes / 60) * ASSUMED_MOTORIZED_SPEED_KM_PER_HOUR;
  const roundTripKm = estimatedOneWayDistanceKm * 2;
  const emissionsKgCo2ePerRoundTrip = Number(
    (roundTripKm * spec.emissionsKgCo2ePerStudentKm).toFixed(2)
  );
  const soloCarEmissions = roundTripKm * SOLO_CAR_EMISSION_KG_PER_KM;
  const co2eSavedVsSoloCarKg = Number(
    Math.max(0, soloCarEmissions - emissionsKgCo2ePerRoundTrip).toFixed(2)
  );

  const activePm25Cap =
    spec.maxSafePm25UgM3 === null
      ? null
      : input.childHasAsthmaOrSensitivity
        ? PM25_SENSITIVE_ACTIVE_CAP_UG_M3
        : spec.maxSafePm25UgM3;
  const activeAqiCap = input.childHasAsthmaOrSensitivity
    ? US_AQI_SENSITIVE_ACTIVE_CAP
    : US_AQI_ACTIVE_COMMUTE_CAP;

  const exceedsPm25 = activePm25Cap !== null && pm25UgM3 > activePm25Cap;
  const exceedsAqi =
    activePm25Cap !== null && typeof usAqi === 'number' && usAqi > activeAqiCap;

  const constraints: TravelConstraintChecks = {
    availability: available,
    budget: spec.costInr <= dailyBudgetInr,
    timing: requiredMinutes <= availableWindowMinutes,
    airQualitySafety: !exceedsPm25 && !exceedsAqi,
    activeDuration:
      spec.maxSafeDurationMinutes === null ||
      requiredMinutes <= spec.maxSafeDurationMinutes
  };

  const rejectionReasons: string[] = [];

  if (!constraints.availability) {
    rejectionReasons.push(
      `${spec.label} is marked unavailable ("No") in household travel options.`
    );
  }
  if (!constraints.budget) {
    const gapInr = spec.costInr - dailyBudgetInr;
    rejectionReasons.push(
      `Cost ${formatCurrencyFromInr(spec.costInr, input.budgetCurrency)} exceeds daily budget ${formatCurrencyFromInr(dailyBudgetInr, input.budgetCurrency)} by ${formatCurrencyFromInr(gapInr, input.budgetCurrency)}.`
    );
  }
  if (!constraints.timing) {
    rejectionReasons.push(
      `Needs ${requiredMinutes} min door-to-door, which exceeds the ${availableWindowMinutes} min window between ${input.earliestReadyTime} ready time and ${input.schoolStartTime} start.`
    );
  }
  if (!constraints.airQualitySafety && activePm25Cap !== null) {
    rejectionReasons.push(
      `Outdoor air (PM2.5 ${pm25UgM3.toFixed(1)} µg/m³${typeof usAqi === 'number' ? `, US AQI ${usAqi}` : ''}) exceeds the child active-commute safety cap (${activePm25Cap.toFixed(1)} µg/m³ / US AQI ${activeAqiCap}).`
    );
  }
  if (!constraints.activeDuration && spec.maxSafeDurationMinutes !== null) {
    rejectionReasons.push(
      `Active commute (${requiredMinutes} min) exceeds ${spec.maxSafeDurationMinutes} min urban roadside exertion cap.`
    );
  }

  const feasible = Object.values(constraints).every(Boolean);
  const recommendedDepartureTime = feasible
    ? formatMinutesToTime(schoolStartMins - requiredMinutes)
    : null;

  return {
    modeId,
    label: spec.label,
    available,
    feasible,
    constraints,
    estimatedCostInr: spec.costInr,
    estimatedCostDisplay: formatCurrencyFromInr(spec.costInr, input.budgetCurrency),
    requiredMinutes,
    recommendedDepartureTime,
    rejectionReasons,
    emissionsKgCo2ePerRoundTrip,
    co2eSavedVsSoloCarKg,
    exposureRiskLevel: computeExposureRiskLevel(spec.enclosedCabin, pm25UgM3),
    personalExposureSummary: spec.exposureNotes,
    emissionsSummary: spec.emissionsNotes
  };
}

/**
 * Evaluates school bus availability, budget fit, and morning timing constraints.
 * Referenced directly in the README and regression tests.
 */
export function evaluateBusAvailability(
  input: HouseholdInput,
  availableWindowMinutes: number,
  pm25UgM3: number,
  usAqi?: number
): TravelOptionEvaluation {
  return checkTravelConstraints(
    'schoolBus',
    input,
    availableWindowMinutes,
    pm25UgM3,
    usAqi
  );
}

export function evaluateAllTravelOptions(
  input: HouseholdInput,
  availableWindowMinutes: number,
  pm25UgM3: number,
  usAqi?: number
): TravelOptionEvaluation[] {
  return TRAVEL_MODE_ORDER.map((modeId) =>
    modeId === 'schoolBus'
      ? evaluateBusAvailability(input, availableWindowMinutes, pm25UgM3, usAqi)
      : checkTravelConstraints(
          modeId,
          input,
          availableWindowMinutes,
          pm25UgM3,
          usAqi
        )
  );
}

function computeExposureRiskLevel(
  enclosedCabin: boolean,
  pm25UgM3: number
): 'Low' | 'Moderate' | 'High' {
  if (pm25UgM3 <= PM25_SENSITIVE_ACTIVE_CAP_UG_M3) {
    return 'Low';
  }
  if (!enclosedCabin && pm25UgM3 > PM25_ACTIVE_COMMUTE_CAP_UG_M3) {
    return 'High';
  }
  if (pm25UgM3 > PM25_VERY_UNHEALTHY_THRESHOLD_UG_M3) {
    return enclosedCabin ? 'Moderate' : 'High';
  }
  return 'Moderate';
}

export function selectBestTravelOption(
  evaluations: TravelOptionEvaluation[],
  pm25UgM3: number,
  usAqi?: number
): TravelOptionEvaluation | null {
  const feasible = evaluations.filter((item) => item.feasible);
  if (feasible.length === 0) {
    return null;
  }

  const isPollutedMorning =
    pm25UgM3 > PM25_ACTIVE_COMMUTE_CAP_UG_M3 ||
    (typeof usAqi === 'number' && usAqi > US_AQI_ACTIVE_COMMUTE_CAP);
  feasible.sort((a, b) => {
    const specA = TRAVEL_MODE_SPECS[a.modeId];
    const specB = TRAVEL_MODE_SPECS[b.modeId];
    const rankA = isPollutedMorning ? specA.smogPriority : specA.cleanAirPriority;
    const rankB = isPollutedMorning ? specB.smogPriority : specB.cleanAirPriority;
    return rankA - rankB;
  });

  return feasible[0] ?? null;
}

/**
 * Returns true only when `target` is the sole failing constraint for a travel mode,
 * ensuring conflict suggestions never claim one change unlocks a multi-failure route.
 */
function failsOnlyConstraint(
  constraints: TravelConstraintChecks,
  target: keyof TravelConstraintChecks
): boolean {
  return (
    !constraints[target] &&
    (Object.keys(constraints) as Array<keyof TravelConstraintChecks>).every(
      (key) => key === target || constraints[key]
    )
  );
}

export function buildConstraintConflictPrompts(
  input: HouseholdInput,
  evaluations: TravelOptionEvaluation[],
  availableWindowMinutes: number,
  pm25UgM3: number,
  usAqi?: number
): ConstraintConflictOption[] {
  const prompts: ConstraintConflictOption[] = [];
  const dailyBudgetInr = convertCurrencyToInr(
    input.dailyBudget,
    input.budgetCurrency
  );

  const busEval = evaluations.find(
    (e) =>
      e.modeId === 'schoolBus' &&
      failsOnlyConstraint(e.constraints, 'availability')
  );
  if (busEval) {
    prompts.push({
      constraint: 'Travel availability (School Bus)',
      suggestion: `Enable School Bus (${busEval.estimatedCostDisplay}, ${busEval.requiredMinutes} min) if a route serves your stop.`
    });
  }

  const sharedAlternative = evaluations.find(
    (e) =>
      (e.modeId === 'carpool' || e.modeId === 'metroOrPublicTransit') &&
      failsOnlyConstraint(e.constraints, 'availability')
  );
  if (sharedAlternative) {
    prompts.push({
      constraint: `Travel availability (${sharedAlternative.label})`,
      suggestion: `Coordinate ${sharedAlternative.label} (${sharedAlternative.estimatedCostDisplay}, needs ${sharedAlternative.requiredMinutes} min).`
    });
  }

  const budgetBlocked = evaluations
    .filter((e) => failsOnlyConstraint(e.constraints, 'budget'))
    .sort((a, b) => a.estimatedCostInr - b.estimatedCostInr);

  if (budgetBlocked[0]) {
    const gapInr = budgetBlocked[0].estimatedCostInr - dailyBudgetInr;
    prompts.push({
      constraint: 'Daily budget',
      suggestion: `Increase daily budget by ${formatCurrencyFromInr(gapInr, input.budgetCurrency)} (to ${budgetBlocked[0].estimatedCostDisplay}) to unlock ${budgetBlocked[0].label}.`
    });
  }

  const timingBlocked = evaluations
    .filter((e) => failsOnlyConstraint(e.constraints, 'timing'))
    .sort((a, b) => a.requiredMinutes - b.requiredMinutes);

  if (timingBlocked[0]) {
    const extraMinutesNeeded =
      timingBlocked[0].requiredMinutes - availableWindowMinutes;
    const newReadyTime = formatMinutesToTime(
      parseTimeToMinutes(input.earliestReadyTime) - extraMinutesNeeded
    );
    prompts.push({
      constraint: 'Morning timing window',
      suggestion: `Leave ${extraMinutesNeeded} min earlier (by ${newReadyTime}) so ${timingBlocked[0].label} (${timingBlocked[0].requiredMinutes} min) reaches school before ${input.schoolStartTime}.`
    });
  }

  const hasSingleConstraintUnlock = prompts.length > 0;

  if (
    pm25UgM3 > PM25_ACTIVE_COMMUTE_CAP_UG_M3 ||
    (typeof usAqi === 'number' && usAqi > US_AQI_ACTIVE_COMMUTE_CAP)
  ) {
    prompts.push({
      constraint: 'School schedule / smog advisory',
      suggestion: `With PM2.5 at ${pm25UgM3.toFixed(1)} µg/m³, ask the school about remote smog-day learning or a delayed morning bell while arranging enclosed transport.`
    });
  }

  if (!hasSingleConstraintUnlock) {
    prompts.push({
      constraint: 'Available travel modes & constraints',
      suggestion:
        'No single constraint change unlocks a safe route today; enable an enclosed option (School Bus, Metro/Transit, or Carpool) and confirm budget and departure time.'
    });
  }

  return prompts.slice(0, 4);
}

import {
  ASSUMED_MOTORIZED_SPEED_KM_PER_HOUR,
  INR_PER_USD,
  PM25_ACTIVE_COMMUTE_CAP_UG_M3,
  PM25_MASK_RECOMMENDED_UG_M3,
  PM25_SENSITIVE_ACTIVE_CAP_UG_M3,
  SOLO_CAR_EMISSION_KG_PER_KM,
  TRAVEL_MODE_SPECS,
  convertCurrencyToInr,
  formatCurrencyFromInr
} from './constants.js';
import {
  buildIndoorAirQualityRecommendation,
  buildSustainableAlternativeRecommendation
} from './indoorAndCommunityRecommendations.js';
import { buildConstraintConflictPrompts } from './travelEvaluator.js';
import type {
  AirQualityReading,
  AssumptionEntry,
  ConstraintConflictOption,
  HouseholdInput,
  RecommendationBlock,
  TravelOptionEvaluation
} from './types.js';

export {
  buildIndoorAirQualityRecommendation,
  buildSustainableAlternativeRecommendation
};

function buildSharedDistanceAssumptions(
  input: HouseholdInput,
  estimatedOneWayDistanceKm: number
): AssumptionEntry[] {
  const entries: AssumptionEntry[] = [
    {
      label: 'Estimated one-way route distance',
      value: `${estimatedOneWayDistanceKm.toFixed(1)} km (from ${input.commuteDurationMinutes} min baseline × ${ASSUMED_MOTORIZED_SPEED_KM_PER_HOUR} km/h assumed urban morning speed)`
    },
    {
      label: 'Baseline solo-car emission factor',
      value: `${SOLO_CAR_EMISSION_KG_PER_KM} kg CO2e / passenger-km`
    }
  ];
  if (input.budgetCurrency === 'USD') {
    entries.push({
      label: 'Currency conversion used',
      value: `1 USD = ${INR_PER_USD} INR`
    });
  }
  return entries;
}

/**
 * Generates the primary morning travel recommendation block, or a structured
 * constraint-conflict summary when every available mode fails hard limits.
 */
export function buildRoutineRecommendation(
  input: HouseholdInput,
  airQuality: AirQualityReading,
  selected: TravelOptionEvaluation | null,
  evaluations: TravelOptionEvaluation[],
  availableWindowMinutes: number,
  estimatedOneWayDistanceKm: number
): {
  block: RecommendationBlock;
  conflictExplanation: string | null;
  constraintChangePrompts: ConstraintConflictOption[];
} {
  const maskRequired =
    airQuality.pm25UgM3 >= PM25_MASK_RECOMMENDED_UG_M3 ||
    input.childHasAsthmaOrSensitivity;
  const baseAssumptions = buildSharedDistanceAssumptions(
    input,
    estimatedOneWayDistanceKm
  );

  if (!selected) {
    const conflictSummary = evaluations
      .map((item) => `${item.label}: ${item.rejectionReasons.join(' ')}`)
      .join(' | ');
    const constraintChangePrompts = buildConstraintConflictPrompts(
      input,
      evaluations,
      availableWindowMinutes,
      airQuality.pm25UgM3,
      airQuality.usAqi
    );
    const formattedBudget = formatCurrencyFromInr(
      convertCurrencyToInr(input.dailyBudget, input.budgetCurrency),
      input.budgetCurrency
    );

    return {
      conflictExplanation: `No travel option fits all active constraints (${input.city}, ${input.schoolStartTime} start, ${input.earliestReadyTime} earliest departure, ${formattedBudget} budget, PM2.5 ${airQuality.pm25UgM3.toFixed(1)} µg/m³). ${conflictSummary}`,
      constraintChangePrompts,
      block: {
        id: 'routine',
        title: 'Travel Conflict — No Feasible Option Today',
        whatToDo:
          'Hold departure until one household constraint is adjusted or verify whether the school offers remote/delayed-start smog relief today.',
        whyItFits: `Every travel mode was disqualified by your current availability, ${formattedBudget} budget, ${availableWindowMinutes}-minute morning window, or ${airQuality.pm25UgM3.toFixed(1)} µg/m³ outdoor PM2.5 safety rule.`,
        emissionsDifference: `Pausing an unplanned solo car trip avoids ~${(estimatedOneWayDistanceKm * 2 * SOLO_CAR_EMISSION_KG_PER_KM).toFixed(2)} kg CO2e of tailpipe emissions this morning.`,
        personalExposureDifference:
          'Keeping the child indoors while resolving transport prevents unmasked roadside PM2.5 spikes during severe winter morning inversion.',
        actionChecklist: constraintChangePrompts.map(
          (item) => `Adjust ${item.constraint}: ${item.suggestion}`
        ),
        assumptions: [
          ...baseAssumptions,
          {
            label: 'Child outdoor active-commute PM2.5 safety cap',
            value: `${(input.childHasAsthmaOrSensitivity ? PM25_SENSITIVE_ACTIVE_CAP_UG_M3 : PM25_ACTIVE_COMMUTE_CAP_UG_M3).toFixed(1)} µg/m³`
          }
        ]
      }
    };
  }

  const spec = TRAVEL_MODE_SPECS[selected.modeId];
  const maskAction = maskRequired
    ? 'Wear a snug child-sized N95/KF94 mask from doorstep to school building.'
    : 'Mask optional at current PM2.5; monitor midday spike alerts.';
  const cabinAction =
    selected.modeId === 'walkOrCycle'
      ? 'Choose shaded side streets away from heavy bus/truck lanes and keep pace steady.'
      : selected.modeId === 'schoolBus'
        ? 'Request closed bus windows along congested intersections and sit away from the rear exhaust.'
        : 'Set vehicle cabin vents to RECIRCULATE (never outside intake) during congested stretches.';

  const rejectedSummary = evaluations
    .filter((item) => item.modeId !== selected.modeId)
    .map((item) =>
      item.feasible
        ? `${item.label} (feasible, ranked lower for ${airQuality.pm25UgM3 > PM25_ACTIVE_COMMUTE_CAP_UG_M3 ? 'smog protection/consolidation' : 'cost'})`
        : `${item.label} (excluded: ${item.rejectionReasons[0]})`
    )
    .slice(0, 3)
    .join('; ');

  const emissionsDifference =
    selected.co2eSavedVsSoloCarKg > 0
      ? `Estimated ${selected.emissionsKgCo2ePerRoundTrip.toFixed(2)} kg CO2e per student round-trip — saves ~${selected.co2eSavedVsSoloCarKg.toFixed(2)} kg CO2e compared with a solo car trip.`
      : `Estimated ${selected.emissionsKgCo2ePerRoundTrip.toFixed(2)} kg CO2e per round-trip (solo vehicle adds congestion and gate idling).`;

  return {
    conflictExplanation: null,
    constraintChangePrompts: [],
    block: {
      id: 'routine',
      title: `Low-Emission Routine: ${selected.label}`,
      whatToDo: `Take the ${selected.label} departing at ${selected.recommendedDepartureTime} (${selected.estimatedCostDisplay}). ${maskAction}`,
      whyItFits: `Fits your ${input.schoolStartTime} start (${selected.requiredMinutes} min <= ${availableWindowMinutes} min window), stays within your ${formatCurrencyFromInr(convertCurrencyToInr(input.dailyBudget, input.budgetCurrency), input.budgetCurrency)} budget, and accounts for ${airQuality.cityQuery} PM2.5 (${airQuality.pm25UgM3.toFixed(1)} µg/m³). Other options: ${rejectedSummary}.`,
      emissionsDifference,
      personalExposureDifference: selected.personalExposureSummary,
      actionChecklist: [
        `Leave home at ${selected.recommendedDepartureTime} (${selected.requiredMinutes} min door-to-door for ${input.schoolStartTime} start).`,
        maskAction,
        cabinAction,
        'Wash hands and face immediately on school arrival to remove settled dust.'
      ],
      assumptions: [
        ...baseAssumptions,
        {
          label: `${selected.label} cost & emission factor`,
          value: `${formatCurrencyFromInr(spec.costInr, input.budgetCurrency)}, ${spec.emissionsKgCo2ePerStudentKm} kg CO2e / student-km`
        },
        {
          label: 'Travel time formula',
          value: `${input.commuteDurationMinutes} min × ${spec.durationMultiplier} + ${spec.boardingBufferMinutes} min buffer = ${selected.requiredMinutes} min`
        }
      ]
    }
  };
}

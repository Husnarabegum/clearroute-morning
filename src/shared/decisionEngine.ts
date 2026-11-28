import {
  ASSUMED_MOTORIZED_SPEED_KM_PER_HOUR,
  convertCurrencyToInr
} from './constants.js';
import {
  buildIndoorAirQualityRecommendation,
  buildRoutineRecommendation,
  buildSustainableAlternativeRecommendation
} from './planRecommendations.js';
import {
  computeAvailableWindowMinutes,
  evaluateAllTravelOptions,
  evaluateBusAvailability,
  selectBestTravelOption
} from './travelEvaluator.js';
import type { AirQualityReading, HouseholdInput, MorningPlan } from './types.js';

export { computePlanDiff, type PreviousPlanSummaryInput } from './planDiff.js';
export {
  computeAvailableWindowMinutes,
  evaluateAllTravelOptions,
  evaluateBusAvailability
};

export function buildMorningPlan(
  input: HouseholdInput,
  airQuality: AirQualityReading,
  nowIso: string = new Date().toISOString()
): MorningPlan {
  const availableWindowMinutes = computeAvailableWindowMinutes(
    input.earliestReadyTime,
    input.schoolStartTime
  );
  const estimatedOneWayDistanceKm =
    (input.commuteDurationMinutes / 60) * ASSUMED_MOTORIZED_SPEED_KM_PER_HOUR;
  const dailyBudgetInr = convertCurrencyToInr(
    input.dailyBudget,
    input.budgetCurrency
  );

  const evaluations = evaluateAllTravelOptions(
    input,
    availableWindowMinutes,
    airQuality.pm25UgM3,
    airQuality.usAqi
  );
  const selected = selectBestTravelOption(
    evaluations,
    airQuality.pm25UgM3,
    airQuality.usAqi
  );

  const allocatedTravelCostInr = selected ? selected.estimatedCostInr : 0;
  const remainingBudgetInr = Math.max(0, dailyBudgetInr - allocatedTravelCostInr);

  const routineResult = buildRoutineRecommendation(
    input,
    airQuality,
    selected,
    evaluations,
    availableWindowMinutes,
    estimatedOneWayDistanceKm
  );
  const indoorAirQuality = buildIndoorAirQualityRecommendation(
    input,
    airQuality,
    remainingBudgetInr
  );
  const sustainableAlternative = buildSustainableAlternativeRecommendation(
    input,
    selected
  );

  return {
    planId: `plan-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    generatedAtIso: nowIso,
    routineStatus: selected ? 'FEASIBLE' : 'NO_FEASIBLE_OPTION',
    selectedModeId: selected ? selected.modeId : null,
    selectedModeLabel: selected ? selected.label : null,
    recommendedDepartureTime: selected ? selected.recommendedDepartureTime : null,
    availableWindowMinutes,
    baselineCommuteDurationMinutes: input.commuteDurationMinutes,
    dailyBudgetInr,
    allocatedTravelCostInr,
    remainingBudgetInr,
    estimatedOneWayDistanceKm: Number(estimatedOneWayDistanceKm.toFixed(1)),
    airQualitySnapshot: airQuality,
    evaluatedTravelOptions: evaluations,
    conflictExplanation: routineResult.conflictExplanation,
    constraintChangePrompts: routineResult.constraintChangePrompts,
    recommendations: {
      routine: routineResult.block,
      indoorAirQuality,
      sustainableAlternative
    }
  };
}

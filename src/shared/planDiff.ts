import {
  TRAVEL_MODE_ORDER,
  TRAVEL_MODE_SPECS,
  formatCurrencyFromInr
} from './constants.js';
import type {
  HouseholdInput,
  MorningPlan,
  PlanDiff,
  TravelModeId
} from './types.js';

export interface PreviousPlanSummaryInput {
  selectedModeId: TravelModeId | null;
  selectedModeLabel: string | null;
  recommendedDepartureTime: string | null;
  allocatedTravelCostInr: number;
  indoorActionTitle: string;
  sustainableActionTitle: string;
  householdInput: HouseholdInput;
}

function collectChangedInputs(
  prevIn: HouseholdInput,
  currentInput: HouseholdInput
): string[] {
  const changedInputs: string[] = [];

  if (prevIn.city !== currentInput.city) {
    changedInputs.push(`City: ${prevIn.city} → ${currentInput.city}`);
  }
  if (prevIn.schoolStartTime !== currentInput.schoolStartTime) {
    changedInputs.push(
      `School start: ${prevIn.schoolStartTime} → ${currentInput.schoolStartTime}`
    );
  }
  if (prevIn.earliestReadyTime !== currentInput.earliestReadyTime) {
    changedInputs.push(
      `Earliest ready time: ${prevIn.earliestReadyTime} → ${currentInput.earliestReadyTime}`
    );
  }
  if (prevIn.commuteDurationMinutes !== currentInput.commuteDurationMinutes) {
    changedInputs.push(
      `Commute duration: ${prevIn.commuteDurationMinutes} min → ${currentInput.commuteDurationMinutes} min`
    );
  }
  if (
    prevIn.dailyBudget !== currentInput.dailyBudget ||
    prevIn.budgetCurrency !== currentInput.budgetCurrency
  ) {
    changedInputs.push(
      `Budget: ${prevIn.dailyBudget} ${prevIn.budgetCurrency} → ${currentInput.dailyBudget} ${currentInput.budgetCurrency}`
    );
  }
  for (const modeId of TRAVEL_MODE_ORDER) {
    if (prevIn.travelOptions[modeId] !== currentInput.travelOptions[modeId]) {
      const label = TRAVEL_MODE_SPECS[modeId].label;
      changedInputs.push(
        `${label} availability: ${prevIn.travelOptions[modeId] ? 'Yes' : 'No'} → ${currentInput.travelOptions[modeId] ? 'Yes' : 'No'}`
      );
    }
  }
  if (prevIn.homePurifier !== currentInput.homePurifier) {
    changedInputs.push(
      `Home purifier: ${prevIn.homePurifier} → ${currentInput.homePurifier}`
    );
  }

  return changedInputs;
}

function buildWhyPlanChanged(
  previous: PreviousPlanSummaryInput,
  current: MorningPlan,
  currentInput: HouseholdInput,
  changedInputs: string[]
): string {
  if (
    previous.selectedModeId === 'schoolBus' &&
    !currentInput.travelOptions.schoolBus
  ) {
    const busEval = current.evaluatedTravelOptions.find(
      (e) => e.modeId === 'schoolBus'
    );
    const busReason =
      busEval?.rejectionReasons[0] ?? 'School Bus marked unavailable.';
    return current.selectedModeLabel
      ? `${busReason} The solver selected ${current.selectedModeLabel} as the next lowest-emission enclosed option fitting your ${currentInput.schoolStartTime} bell and ${formatCurrencyFromInr(current.dailyBudgetInr, currentInput.budgetCurrency)} budget.`
      : `${busReason} No remaining enabled travel option satisfied all timing, budget, and smog safety constraints.`;
  }

  if (current.routineStatus === 'NO_FEASIBLE_OPTION') {
    return (
      current.conflictExplanation ??
      'Updated constraints left no travel mode feasible.'
    );
  }

  if (changedInputs.length > 0 && current.selectedModeLabel) {
    return `After updating (${changedInputs.join('; ')}), ${current.selectedModeLabel} became the top-ranked feasible choice under your active rules.`;
  }

  return 'Plan recalculated using your latest household inputs.';
}

/**
 * Computes a human-readable diff between a previous plan and the new plan
 * so parents clearly see what changed, what stayed relevant, and why.
 */
export function computePlanDiff(
  previous: PreviousPlanSummaryInput | undefined,
  current: MorningPlan,
  currentInput: HouseholdInput
): PlanDiff | null {
  if (!previous) {
    return null;
  }

  const changedInputs = collectChangedInputs(
    previous.householdInput,
    currentInput
  );
  const whatChanged: string[] = [];
  const whatStayedRelevant: string[] = [];

  if (previous.selectedModeId !== current.selectedModeId) {
    const prevDesc = previous.selectedModeLabel
      ? `${previous.selectedModeLabel} (depart ${previous.recommendedDepartureTime ?? 'N/A'}, ${formatCurrencyFromInr(previous.allocatedTravelCostInr, currentInput.budgetCurrency)})`
      : 'No feasible travel option';
    const currDesc = current.selectedModeLabel
      ? `${current.selectedModeLabel} (depart ${current.recommendedDepartureTime ?? 'N/A'}, ${formatCurrencyFromInr(current.allocatedTravelCostInr, currentInput.budgetCurrency)})`
      : 'No feasible travel option (constraint conflict)';
    whatChanged.push(`Morning travel routine: ${prevDesc} → ${currDesc}.`);
  } else {
    whatStayedRelevant.push(
      `Morning travel option stayed ${current.selectedModeLabel ?? 'in conflict state'}.`
    );
  }

  if (
    previous.indoorActionTitle === current.recommendations.indoorAirQuality.title
  ) {
    whatStayedRelevant.push(
      `Indoor Air Quality action stayed relevant (${current.recommendations.indoorAirQuality.title}) because outdoor PM2.5 (${current.airQualitySnapshot.pm25UgM3.toFixed(1)} µg/m³), home setup, and remaining budget (${formatCurrencyFromInr(current.remainingBudgetInr, currentInput.budgetCurrency)}) still support it.`
    );
  } else {
    whatChanged.push(
      `Indoor Air Quality action adjusted: ${previous.indoorActionTitle} → ${current.recommendations.indoorAirQuality.title}.`
    );
  }

  if (
    previous.sustainableActionTitle ===
    current.recommendations.sustainableAlternative.title
  ) {
    whatStayedRelevant.push(
      `Sustainable Community Alternative stayed relevant (${current.recommendations.sustainableAlternative.title}).`
    );
  } else {
    whatChanged.push(
      `Sustainable Community Alternative updated: ${previous.sustainableActionTitle} → ${current.recommendations.sustainableAlternative.title}.`
    );
  }

  return {
    hasPreviousPlan: true,
    changedInputs,
    whatChanged,
    whatStayedRelevant,
    whyItChanged: buildWhyPlanChanged(
      previous,
      current,
      currentInput,
      changedInputs
    )
  };
}

import { ApiError } from '@google/genai';
import {
  convertCurrencyToInr,
  formatCurrencyFromInr
} from '../../shared/constants.js';
import { computeAvailableWindowMinutes } from '../../shared/decisionEngine.js';
import type {
  AiExplanationResult,
  AirQualityReading,
  ChatMessage,
  ChatResponsePayload,
  HouseholdInput,
  MorningPlan,
  PlanDiff
} from '../../shared/types.js';

export type GeminiFailureCategory =
  | 'timeout'
  | 'rate_limit'
  | 'config_error'
  | 'provider_error';

export interface GeminiFailureDiagnosis {
  category: GeminiFailureCategory;
  status: number | null;
  note: string;
}

export interface ChatContextInput {
  question: string;
  householdInput: HouseholdInput;
  airQuality: AirQualityReading;
  planSummary: {
    routineStatus: 'FEASIBLE' | 'NO_FEASIBLE_OPTION';
    selectedModeLabel: string | null;
    recommendedDepartureTime: string | null;
    availableWindowMinutes?: number;
    baselineCommuteDurationMinutes?: number;
    selectedModeDurationMinutes?: number | null;
    allocatedTravelCostInr: number;
    remainingBudgetInr: number;
    conflictExplanation: string | null;
    constraintChangePrompts: Array<{ constraint: string; suggestion: string }>;
    routineWhat: string;
    indoorWhat: string;
    sustainableWhat: string;
    rejectedModes: Array<{ label: string; reasons: string[] }>;
  };
  planDiff?: PlanDiff | null;
  history: ChatMessage[];
}

export interface TimingFacts {
  earliestReadyTime: string;
  schoolStartTime: string;
  availableWindowMinutes: number;
  baselineCommuteDurationMinutes: number;
  selectedModeDurationMinutes: number | null;
  recommendedDepartureTime: string | null;
}

export function classifyGeminiError(err: unknown): GeminiFailureDiagnosis {
  let status: number | null = null;
  if (err instanceof ApiError) {
    status = err.status;
  } else if (
    typeof err === 'object' &&
    err !== null &&
    'status' in err &&
    typeof (err as { status: unknown }).status === 'number'
  ) {
    status = (err as { status: number }).status;
  }

  const name = err instanceof Error ? err.name.toLowerCase() : '';
  const msg = err instanceof Error ? err.message.toLowerCase() : '';

  if (
    name === 'aborterror' ||
    msg.includes('timed out') ||
    msg.includes('timeout') ||
    msg.includes('aborted') ||
    status === 408 ||
    status === 504
  ) {
    return {
      category: 'timeout',
      status,
      note: 'Gemini request timed out; showing deterministic grounded response.'
    };
  }

  if (
    status === 429 ||
    msg.includes('resource_exhausted') ||
    msg.includes('rate limit') ||
    msg.includes('quota')
  ) {
    return {
      category: 'rate_limit',
      status: status ?? 429,
      note: 'Gemini rate limit or quota reached (HTTP 429); showing deterministic grounded response.'
    };
  }

  if (
    status === 400 ||
    status === 401 ||
    status === 403 ||
    status === 404 ||
    msg.includes('api_key') ||
    msg.includes('api key') ||
    msg.includes('permission_denied') ||
    msg.includes('unauthenticated') ||
    msg.includes('not found')
  ) {
    return {
      category: 'config_error',
      status,
      note: `Gemini configuration error${status ? ` (HTTP ${status})` : ''}; verify GEMINI_API_KEY and GEMINI_MODEL. Showing deterministic grounded response.`
    };
  }

  return {
    category: 'provider_error',
    status,
    note: `Gemini provider unavailable${status ? ` (HTTP ${status})` : ''}; showing deterministic grounded response.`
  };
}

export function buildTimingFacts(
  input: HouseholdInput,
  options: {
    selectedModeDurationMinutes?: number | null;
    recommendedDepartureTime?: string | null;
  }
): TimingFacts {
  return {
    earliestReadyTime: input.earliestReadyTime,
    schoolStartTime: input.schoolStartTime,
    availableWindowMinutes: computeAvailableWindowMinutes(
      input.earliestReadyTime,
      input.schoolStartTime
    ),
    baselineCommuteDurationMinutes: input.commuteDurationMinutes,
    selectedModeDurationMinutes: options.selectedModeDurationMinutes ?? null,
    recommendedDepartureTime: options.recommendedDepartureTime ?? null
  };
}

export function buildDeterministicPlanFallback(
  input: HouseholdInput,
  plan: MorningPlan,
  diff: PlanDiff | null,
  note: string
): AiExplanationResult {
  const budgetText = formatCurrencyFromInr(
    plan.dailyBudgetInr,
    input.budgetCurrency
  );
  const parts: string[] = [];

  if (diff?.hasPreviousPlan) {
    parts.push(
      `Update summary: ${diff.whyItChanged} Stayed relevant: ${diff.whatStayedRelevant.join(' ') || 'Indoor and community actions remain aligned.'}`
    );
  }

  if (plan.routineStatus === 'NO_FEASIBLE_OPTION') {
    const promptText = plan.constraintChangePrompts
      .map((c) => `${c.constraint} (${c.suggestion})`)
      .join('; ');
    parts.push(
      `No travel option fits all active constraints for ${input.city} (${input.earliestReadyTime} ready to ${input.schoolStartTime} start = ${plan.availableWindowMinutes} min window, ${plan.baselineCommuteDurationMinutes} min baseline commute, ${budgetText} budget, PM2.5 ${plan.airQualitySnapshot.pm25UgM3.toFixed(1)} µg/m³). Which constraint can change today? Options: ${promptText}.`
    );
  } else {
    parts.push(
      `For ${input.city} (PM2.5 ${plan.airQualitySnapshot.pm25UgM3.toFixed(1)} µg/m³, ${plan.airQualitySnapshot.category}), the deterministic planner recommends ${plan.selectedModeLabel} leaving at ${plan.recommendedDepartureTime} within your ${plan.availableWindowMinutes}-minute morning window (${input.earliestReadyTime} ready to ${input.schoolStartTime} start; ${plan.baselineCommuteDurationMinutes}-minute baseline commute) and ${budgetText} budget.`
    );
    parts.push(
      `Remember: shared transit cuts per-student tailpipe emissions, while closed windows plus a snug N95/KF94 mask and home filtration (${plan.recommendations.indoorAirQuality.title}) protect what your child actually breathes.`
    );
  }

  return {
    text: parts.join(' '),
    source: 'Deterministic Fallback (Gemini Unavailable)',
    model: null,
    usedFallback: true,
    note
  };
}

function formatTimingExplanation(
  timing: TimingFacts,
  planSummary: ChatContextInput['planSummary']
): string {
  const windowSentence = `Your available morning window is ${timing.availableWindowMinutes} minutes (from ${timing.earliestReadyTime} earliest ready time to ${timing.schoolStartTime} school start), while your baseline one-way commute duration is ${timing.baselineCommuteDurationMinutes} minutes.`;

  if (
    planSummary.routineStatus === 'FEASIBLE' &&
    planSummary.selectedModeLabel &&
    timing.recommendedDepartureTime
  ) {
    if (timing.selectedModeDurationMinutes !== null) {
      const slack =
        timing.availableWindowMinutes - timing.selectedModeDurationMinutes;
      return `${windowSentence} ${planSummary.selectedModeLabel} takes ${timing.selectedModeDurationMinutes} minutes door-to-door (including mode factor and boarding buffer), so departing at ${timing.recommendedDepartureTime} fits inside your ${timing.availableWindowMinutes}-minute window with ${Math.max(0, slack)} minutes of margin before ${timing.schoolStartTime}.`;
    }
    return `${windowSentence} ${planSummary.selectedModeLabel} departs at ${timing.recommendedDepartureTime} to arrive by ${timing.schoolStartTime}.`;
  }

  return `${windowSentence} No enabled travel option fits inside this ${timing.availableWindowMinutes}-minute window together with your active budget and smog safety limits.`;
}

export function buildDeterministicChatFallback(
  context: ChatContextInput,
  timing: TimingFacts,
  note: string
): ChatResponsePayload {
  const q = context.question.toLowerCase();
  const { householdInput, airQuality, planSummary, planDiff } = context;
  const budgetText = formatCurrencyFromInr(
    convertCurrencyToInr(
      householdInput.dailyBudget,
      householdInput.budgetCurrency
    ),
    householdInput.budgetCurrency
  );

  const asksAboutTiming =
    /\b(time|timing|window|minute|minutes|start|ready|depart|departure|leave|duration|commute|buffer|schedule|early|late)\b/.test(
      q
    );
  const timingExplanation = formatTimingExplanation(timing, planSummary);

  let answer: string;

  if (
    (q.includes('change') || q.includes('why') || q.includes('bus')) &&
    planDiff?.hasPreviousPlan
  ) {
    const changed =
      planDiff.whatChanged.join(' ') || 'Your travel constraint updated.';
    const stayed =
      planDiff.whatStayedRelevant.join(' ') ||
      'Indoor air quality and school community actions stayed relevant.';
    answer = `${changed} Reason: ${planDiff.whyItChanged} What stayed relevant: ${stayed}${asksAboutTiming ? ` ${timingExplanation}` : ''} (Current inputs: ${householdInput.city}, ${timing.earliestReadyTime} ready to ${timing.schoolStartTime} start [${timing.availableWindowMinutes} min window, ${timing.baselineCommuteDurationMinutes} min baseline commute], School Bus = ${householdInput.travelOptions.schoolBus ? 'Yes' : 'No'}, budget ${budgetText}, PM2.5 ${airQuality.pm25UgM3.toFixed(1)} µg/m³).`;
  } else if (asksAboutTiming) {
    answer = `${timingExplanation} (Current inputs: ${householdInput.city}, School Bus = ${householdInput.travelOptions.schoolBus ? 'Yes' : 'No'}, budget ${budgetText}, PM2.5 ${airQuality.pm25UgM3.toFixed(1)} µg/m³).`;
  } else if (planSummary.routineStatus === 'NO_FEASIBLE_OPTION') {
    const suggestions = planSummary.constraintChangePrompts
      .map((c) => `${c.constraint}: ${c.suggestion}`)
      .join(' | ');
    answer = `No travel option currently fits all constraints for ${householdInput.city} (${timing.earliestReadyTime} ready to ${timing.schoolStartTime} start = ${timing.availableWindowMinutes} min window, ${timing.baselineCommuteDurationMinutes} min baseline commute, ${budgetText} budget, PM2.5 ${airQuality.pm25UgM3.toFixed(1)} µg/m³). Conflict: ${planSummary.conflictExplanation ?? 'All options disqualified.'} Which constraint can change today? Suggested adjustments: ${suggestions}`;
  } else {
    const rejected =
      planSummary.rejectedModes.length > 0
        ? `Excluded options: ${planSummary.rejectedModes
            .map((m) => `${m.label} (${m.reasons.join('; ')})`)
            .join(' | ')}.`
        : '';
    answer = `Based on your latest inputs for ${householdInput.city} (${timing.earliestReadyTime} ready to ${timing.schoolStartTime} start = ${timing.availableWindowMinutes} min window, ${timing.baselineCommuteDurationMinutes} min baseline commute, ${budgetText} budget, School Bus = ${householdInput.travelOptions.schoolBus ? 'Yes' : 'No'}, PM2.5 ${airQuality.pm25UgM3.toFixed(1)} µg/m³): ${planSummary.routineWhat} ${rejected} Meanwhile, indoor protection (${planSummary.indoorWhat}) lowers what your child breathes at home, separate from commute tailpipe emissions.`;
  }

  return {
    answer,
    source: 'Deterministic Fallback (Gemini Unavailable)',
    model: null,
    usedFallback: true,
    note
  };
}

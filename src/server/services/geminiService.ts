import { GoogleGenAI } from '@google/genai';
import type {
  AiExplanationResult,
  ChatResponsePayload,
  HouseholdInput,
  MorningPlan,
  PlanDiff
} from '../../shared/types.js';
import { BoundedTtlCache } from './boundedCache.js';
import {
  buildDeterministicChatFallback,
  buildDeterministicPlanFallback,
  buildTimingFacts,
  classifyGeminiError,
  type ChatContextInput,
  type GeminiFailureCategory,
  type GeminiFailureDiagnosis,
  type TimingFacts
} from './geminiFallbacks.js';

export {
  classifyGeminiError,
  type ChatContextInput,
  type GeminiFailureCategory,
  type GeminiFailureDiagnosis,
  type TimingFacts
};

const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const GEMINI_TIMEOUT_MS = 18000;
const DEFAULT_TRANSIENT_RETRY_DELAY_MS = 300;
const PLAN_EXPLANATION_CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_EXPLANATION_CACHE_ENTRIES = 100;

export interface GeminiClientLike {
  generateText(params: {
    model: string;
    systemInstruction: string;
    contents: string;
    abortSignal?: AbortSignal;
  }): Promise<string>;
}

export class SdkGeminiClient implements GeminiClientLike {
  private readonly ai: GoogleGenAI;

  constructor(apiKey: string) {
    this.ai = new GoogleGenAI({ apiKey });
  }

  async generateText(params: {
    model: string;
    systemInstruction: string;
    contents: string;
    abortSignal?: AbortSignal;
  }): Promise<string> {
    const response = await this.ai.models.generateContent({
      model: params.model,
      contents: params.contents,
      config: {
        systemInstruction: params.systemInstruction,
        temperature: 0.2,
        maxOutputTokens: 500,
        abortSignal: params.abortSignal
      }
    });
    const text = response.text?.trim();
    if (!text) {
      throw new Error('Empty Gemini response');
    }
    return text;
  }
}

export class GeminiCoachService {
  private readonly model: string;
  private readonly client: GeminiClientLike | null;
  private readonly timeoutMs: number;
  private readonly retryDelayMs: number;
  private readonly explanationCache = new BoundedTtlCache<AiExplanationResult>(
    MAX_EXPLANATION_CACHE_ENTRIES
  );

  constructor(options?: {
    apiKey?: string;
    model?: string;
    client?: GeminiClientLike | null;
    timeoutMs?: number;
    retryDelayMs?: number;
  }) {
    const resolvedKey = (
      options?.apiKey ??
      process.env.GEMINI_API_KEY ??
      ''
    ).trim();
    this.model =
      (
        options?.model ??
        process.env.GEMINI_MODEL ??
        DEFAULT_GEMINI_MODEL
      ).trim() || DEFAULT_GEMINI_MODEL;
    this.timeoutMs = options?.timeoutMs ?? GEMINI_TIMEOUT_MS;
    this.retryDelayMs =
      options?.retryDelayMs ?? DEFAULT_TRANSIENT_RETRY_DELAY_MS;

    if (options?.client !== undefined) {
      this.client = options.client;
    } else {
      this.client = resolvedKey ? new SdkGeminiClient(resolvedKey) : null;
    }
  }

  public isConfigured(): boolean {
    return this.client !== null;
  }

  public getModelName(): string {
    return this.model;
  }

  public async explainMorningPlan(
    input: HouseholdInput,
    plan: MorningPlan,
    diff: PlanDiff | null
  ): Promise<AiExplanationResult> {
    if (!this.client) {
      return buildDeterministicPlanFallback(
        input,
        plan,
        diff,
        'GEMINI_API_KEY is not configured on the server.'
      );
    }

    const cacheKey = JSON.stringify({
      city: input.city,
      start: input.schoolStartTime,
      ready: input.earliestReadyTime,
      dur: input.commuteDurationMinutes,
      budget: input.dailyBudget,
      currency: input.budgetCurrency,
      travel: input.travelOptions,
      purifier: input.homePurifier,
      vent: input.homeVentilation,
      asthma: input.childHasAsthmaOrSensitivity,
      pm25: plan.airQualitySnapshot.pm25UgM3,
      mode: plan.selectedModeId,
      diffChanged: diff?.changedInputs ?? []
    });

    const cached = this.explanationCache.get(cacheKey);
    if (cached) {
      return cached;
    }

    const selectedEval = plan.evaluatedTravelOptions.find(
      (item) => item.modeId === plan.selectedModeId
    );
    const timingFacts = buildTimingFacts(input, {
      selectedModeDurationMinutes: selectedEval?.requiredMinutes ?? null,
      recommendedDepartureTime: plan.recommendedDepartureTime
    });

    const systemInstruction = [
      'You are the ClearRoute Morning family clean-air coach.',
      'Explain the computed morning plan concisely in plain language using ONLY the structured plan facts provided.',
      'Never override or invent travel feasibility, costs, departure times, or air-quality readings.',
      'Distinguish timingFacts.availableWindowMinutes (schoolStartTime minus earliestReadyTime) from timingFacts.baselineCommuteDurationMinutes (the baseline one-way commute duration before mode multipliers and boarding buffers).',
      'Explicitly distinguish community/tailpipe emissions from what the child personally breathes.',
      'If routineStatus is NO_FEASIBLE_OPTION, clearly explain the constraint conflict and ask the parent which constraint can change today.',
      'If a planDiff is present, briefly state what changed, what stayed relevant, and why.'
    ].join(' ');

    const contents = JSON.stringify({
      householdInput: input,
      timingFacts,
      airQuality: {
        location: plan.airQualitySnapshot.resolvedLocation,
        pm25UgM3: plan.airQualitySnapshot.pm25UgM3,
        usAqi: plan.airQualitySnapshot.usAqi,
        category: plan.airQualitySnapshot.category,
        source: plan.airQualitySnapshot.source
      },
      computedPlan: {
        routineStatus: plan.routineStatus,
        selectedModeLabel: plan.selectedModeLabel,
        recommendedDepartureTime: plan.recommendedDepartureTime,
        availableWindowMinutes: timingFacts.availableWindowMinutes,
        baselineCommuteDurationMinutes:
          timingFacts.baselineCommuteDurationMinutes,
        remainingBudgetInr: plan.remainingBudgetInr,
        conflictExplanation: plan.conflictExplanation,
        constraintChangePrompts: plan.constraintChangePrompts,
        routine: plan.recommendations.routine.whatToDo,
        indoorAirQuality: plan.recommendations.indoorAirQuality.whatToDo,
        sustainableAlternative:
          plan.recommendations.sustainableAlternative.whatToDo
      },
      planDiff: diff
    });

    const outcome = await this.generateWithDiagnostics(
      'explainMorningPlan',
      systemInstruction,
      contents
    );

    if (!outcome.ok) {
      return buildDeterministicPlanFallback(
        input,
        plan,
        diff,
        outcome.diagnosis.note
      );
    }

    const result: AiExplanationResult = {
      text: outcome.text,
      source: 'Gemini AI',
      model: this.model,
      usedFallback: false,
      note: null
    };
    this.explanationCache.set(cacheKey, result, PLAN_EXPLANATION_CACHE_TTL_MS);
    return result;
  }

  public async answerFollowUp(
    context: ChatContextInput
  ): Promise<ChatResponsePayload> {
    const timingFacts = buildTimingFacts(context.householdInput, {
      selectedModeDurationMinutes:
        context.planSummary.selectedModeDurationMinutes ?? null,
      recommendedDepartureTime: context.planSummary.recommendedDepartureTime
    });

    if (!this.client) {
      return buildDeterministicChatFallback(
        context,
        timingFacts,
        'GEMINI_API_KEY is not configured on the server.'
      );
    }

    const systemInstruction = [
      'You are the ClearRoute Morning follow-up Q&A assistant.',
      'Answer the parent’s question using ONLY the latest household inputs, timingFacts, air-quality snapshot, computed plan, and planDiff provided.',
      'Be specific about constraints (travel availability, budget with units, timing window, and PM2.5 safety thresholds).',
      'When timing is relevant, clearly distinguish timingFacts.availableWindowMinutes (schoolStartTime minus earliestReadyTime) from timingFacts.baselineCommuteDurationMinutes (the baseline one-way commute duration before mode multipliers/buffers) and selectedModeDurationMinutes.',
      'Distinguish reduced tailpipe emissions from personal child PM2.5 exposure whenever travel modes are discussed.',
      'If routineStatus is NO_FEASIBLE_OPTION, explain why every option failed and ask which constraint the parent can change.',
      'If planDiff is provided and the user asks why the plan changed, directly explain what changed, what stayed relevant (like IAQ/community actions), and why.'
    ].join(' ');

    const contents = JSON.stringify({
      latestHouseholdInput: context.householdInput,
      timingFacts,
      airQuality: context.airQuality,
      currentPlan: {
        ...context.planSummary,
        availableWindowMinutes: timingFacts.availableWindowMinutes,
        baselineCommuteDurationMinutes:
          timingFacts.baselineCommuteDurationMinutes
      },
      planDiff: context.planDiff ?? null,
      recentHistory: context.history.slice(-4),
      userQuestion: context.question
    });

    const outcome = await this.generateWithDiagnostics(
      'answerFollowUp',
      systemInstruction,
      contents
    );

    if (!outcome.ok) {
      return buildDeterministicChatFallback(
        context,
        timingFacts,
        outcome.diagnosis.note
      );
    }

    return {
      answer: outcome.text,
      source: 'Gemini AI',
      model: this.model,
      usedFallback: false,
      note: null
    };
  }

  private async generateWithDiagnostics(
    operation: 'explainMorningPlan' | 'answerFollowUp',
    systemInstruction: string,
    contents: string
  ): Promise<
    { ok: true; text: string } | { ok: false; diagnosis: GeminiFailureDiagnosis }
  > {
    if (!this.client) {
      return {
        ok: false,
        diagnosis: {
          category: 'config_error',
          status: null,
          note: 'GEMINI_API_KEY is not configured on the server.'
        }
      };
    }

    const maxAttempts = 2;
    let lastDiagnosis: GeminiFailureDiagnosis = {
      category: 'provider_error',
      status: null,
      note: 'Gemini service unavailable; showing deterministic grounded response.'
    };

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const text = await this.callWithTimeout(systemInstruction, contents);
        return { ok: true, text };
      } catch (err) {
        lastDiagnosis = classifyGeminiError(err);
        // Log only non-sensitive metadata (no API key, prompts, or household data).
        console.warn(
          '[GeminiCoachFallback]',
          JSON.stringify({
            operation,
            attempt,
            category: lastDiagnosis.category,
            status: lastDiagnosis.status,
            model: this.model
          })
        );

        const isTransient =
          lastDiagnosis.category === 'rate_limit' ||
          lastDiagnosis.category === 'provider_error';
        if (!isTransient || attempt >= maxAttempts) {
          break;
        }
        if (this.retryDelayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, this.retryDelayMs));
        }
      }
    }

    return { ok: false, diagnosis: lastDiagnosis };
  }

  private async callWithTimeout(
    systemInstruction: string,
    contents: string
  ): Promise<string> {
    if (!this.client) {
      throw new Error('Gemini client is not configured');
    }

    const controller = new AbortController();
    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;

    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutHandle = setTimeout(() => {
        controller.abort();
        reject(new Error(`Gemini request timed out after ${this.timeoutMs}ms`));
      }, this.timeoutMs);
    });

    try {
      return await Promise.race([
        this.client.generateText({
          model: this.model,
          systemInstruction,
          contents,
          abortSignal: controller.signal
        }),
        timeoutPromise
      ]);
    } finally {
      if (timeoutHandle !== undefined) {
        clearTimeout(timeoutHandle);
      }
    }
  }
}

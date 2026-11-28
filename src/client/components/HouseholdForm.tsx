import { useRef, useState, type FormEvent } from 'react';
import type { HouseholdInput, TravelModeId } from '../../shared/types.js';
import { HouseholdInputSchema } from '../../shared/validation.js';
import { HomeContextFieldset } from './HomeContextFieldset.js';
import { TravelOptionsFieldset } from './TravelOptionsFieldset.js';

interface HouseholdFormProps {
  value: HouseholdInput;
  onChange: (next: HouseholdInput) => void;
  onSubmit: (validated: HouseholdInput) => Promise<void>;
  onResetDefaults: () => void;
  hasGeneratedPlan: boolean;
  isSubmitting: boolean;
}

function describeField(
  errorId: string,
  hasError: boolean,
  hintId?: string
): string | undefined {
  if (hasError && hintId) return `${hintId} ${errorId}`;
  if (hasError) return errorId;
  return hintId;
}

/**
 * Household constraints, available travel modes, budget, and indoor air-quality context form.
 */
export function HouseholdForm({
  value,
  onChange,
  onSubmit,
  onResetDefaults,
  hasGeneratedPlan,
  isSubmitting
}: HouseholdFormProps) {
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const errorSummaryRef = useRef<HTMLDivElement>(null);

  function updateTravelOption(modeId: TravelModeId, checked: boolean) {
    onChange({
      ...value,
      travelOptions: {
        ...value.travelOptions,
        [modeId]: checked
      }
    });
  }

  async function handleFormSubmit(event: FormEvent) {
    event.preventDefault();
    const parsed = HouseholdInputSchema.safeParse(value);
    if (!parsed.success) {
      const nextErrors: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? 'form');
        if (!nextErrors[key]) {
          nextErrors[key] = issue.message;
        }
      }
      setFieldErrors(nextErrors);
      setSummaryError(
        parsed.error.issues[0]?.message ??
          'Please fix the highlighted fields before generating your plan.'
      );
      queueMicrotask(() => errorSummaryRef.current?.focus());
      return;
    }

    setFieldErrors({});
    setSummaryError(null);
    await onSubmit(parsed.data);
  }

  return (
    <section className="card" aria-labelledby="household-form-heading">
      <h2 id="household-form-heading">Household Constraints &amp; Options</h2>

      {summaryError && (
        <div
          ref={errorSummaryRef}
          tabIndex={-1}
          className="alert alert--danger"
          role="alert"
        >
          <strong>Check form inputs:</strong> {summaryError}
        </div>
      )}

      <form onSubmit={handleFormSubmit} noValidate aria-busy={isSubmitting}>
        <div className="form-field">
          <label htmlFor="city-input">City / Metro Area</label>
          <input
            id="city-input"
            type="text"
            autoComplete="address-level2"
            value={value.city}
            onChange={(e) => onChange({ ...value, city: e.target.value })}
            aria-invalid={Boolean(fieldErrors.city)}
            aria-describedby={describeField(
              'city-error',
              Boolean(fieldErrors.city),
              'city-hint'
            )}
          />
          <span id="city-hint" className="field-hint">
            Example: Delhi-NCR, Lahore, Bengaluru, London.
          </span>
          {fieldErrors.city && (
            <p id="city-error" className="field-error">
              {fieldErrors.city}
            </p>
          )}
        </div>

        <div className="form-row-2">
          <div className="form-field">
            <label htmlFor="school-start-time">School Start Time</label>
            <input
              id="school-start-time"
              type="time"
              value={value.schoolStartTime}
              onChange={(e) =>
                onChange({ ...value, schoolStartTime: e.target.value })
              }
              aria-invalid={Boolean(fieldErrors.schoolStartTime)}
              aria-describedby={describeField(
                'school-start-error',
                Boolean(fieldErrors.schoolStartTime)
              )}
            />
            {fieldErrors.schoolStartTime && (
              <p id="school-start-error" className="field-error">
                {fieldErrors.schoolStartTime}
              </p>
            )}
          </div>

          <div className="form-field">
            <label htmlFor="earliest-ready-time">Earliest Home Departure</label>
            <input
              id="earliest-ready-time"
              type="time"
              value={value.earliestReadyTime}
              onChange={(e) =>
                onChange({ ...value, earliestReadyTime: e.target.value })
              }
              aria-invalid={Boolean(fieldErrors.earliestReadyTime)}
              aria-describedby={describeField(
                'earliest-ready-error',
                Boolean(fieldErrors.earliestReadyTime),
                'earliest-ready-hint'
              )}
            />
            <span id="earliest-ready-hint" className="field-hint">
              When your child is ready to step out.
            </span>
            {fieldErrors.earliestReadyTime && (
              <p id="earliest-ready-error" className="field-error">
                {fieldErrors.earliestReadyTime}
              </p>
            )}
          </div>
        </div>

        <div className="form-field">
          <label htmlFor="commute-duration">
            Baseline One-Way Commute Duration (minutes)
          </label>
          <input
            id="commute-duration"
            type="number"
            min={5}
            max={180}
            value={
              Number.isNaN(value.commuteDurationMinutes)
                ? ''
                : value.commuteDurationMinutes
            }
            onChange={(e) =>
              onChange({
                ...value,
                commuteDurationMinutes:
                  e.target.value === '' ? NaN : Number(e.target.value)
              })
            }
            aria-invalid={Boolean(fieldErrors.commuteDurationMinutes)}
            aria-describedby={describeField(
              'commute-duration-error',
              Boolean(fieldErrors.commuteDurationMinutes),
              'commute-duration-hint'
            )}
          />
          <span id="commute-duration-hint" className="field-hint">
            Used to compute door-to-door time and estimated distance per mode.
          </span>
          {fieldErrors.commuteDurationMinutes && (
            <p id="commute-duration-error" className="field-error">
              {fieldErrors.commuteDurationMinutes}
            </p>
          )}
        </div>

        <div className="form-row-2">
          <div className="form-field">
            <label htmlFor="daily-budget">
              Daily Morning Budget (
              {value.budgetCurrency === 'INR' ? '₹ INR/day' : '$ USD/day'})
            </label>
            <input
              id="daily-budget"
              type="number"
              min={0}
              max={100000}
              step={value.budgetCurrency === 'INR' ? 5 : 0.25}
              value={Number.isNaN(value.dailyBudget) ? '' : value.dailyBudget}
              onChange={(e) =>
                onChange({
                  ...value,
                  dailyBudget:
                    e.target.value === '' ? NaN : Number(e.target.value)
                })
              }
              aria-invalid={Boolean(fieldErrors.dailyBudget)}
              aria-describedby={describeField(
                'daily-budget-error',
                Boolean(fieldErrors.dailyBudget)
              )}
            />
            {fieldErrors.dailyBudget && (
              <p id="daily-budget-error" className="field-error">
                {fieldErrors.dailyBudget}
              </p>
            )}
          </div>

          <div className="form-field">
            <label htmlFor="budget-currency">Budget Currency</label>
            <select
              id="budget-currency"
              value={value.budgetCurrency}
              onChange={(e) =>
                onChange({
                  ...value,
                  budgetCurrency: e.target.value as 'INR' | 'USD'
                })
              }
            >
              <option value="INR">INR (₹ / day)</option>
              <option value="USD">USD ($ / day)</option>
            </select>
          </div>
        </div>

        <TravelOptionsFieldset
          travelOptions={value.travelOptions}
          budgetCurrency={value.budgetCurrency}
          onToggleMode={updateTravelOption}
        />

        <HomeContextFieldset
          homePurifier={value.homePurifier}
          homeVentilation={value.homeVentilation}
          childHasAsthmaOrSensitivity={value.childHasAsthmaOrSensitivity}
          onChangePurifier={(homePurifier) =>
            onChange({ ...value, homePurifier })
          }
          onChangeVentilation={(homeVentilation) =>
            onChange({ ...value, homeVentilation })
          }
          onChangeAsthma={(childHasAsthmaOrSensitivity) =>
            onChange({ ...value, childHasAsthmaOrSensitivity })
          }
        />

        <div className="button-row">
          <button
            type="submit"
            className="btn btn--primary"
            disabled={isSubmitting}
          >
            {isSubmitting
              ? 'Calculating Plan...'
              : hasGeneratedPlan
                ? 'Update Morning Plan'
                : 'Generate Morning Plan'}
          </button>
          <button
            type="button"
            className="btn"
            onClick={onResetDefaults}
            disabled={isSubmitting}
          >
            Reset Delhi-NCR Defaults
          </button>
        </div>
      </form>
    </section>
  );
}

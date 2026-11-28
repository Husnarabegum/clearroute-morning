import {
  TRAVEL_MODE_ORDER,
  TRAVEL_MODE_SPECS,
  formatCurrencyFromInr
} from '../../shared/constants.js';
import type {
  BudgetCurrency,
  TravelAvailability,
  TravelModeId
} from '../../shared/types.js';

interface TravelOptionsFieldsetProps {
  travelOptions: TravelAvailability;
  budgetCurrency: BudgetCurrency;
  onToggleMode: (modeId: TravelModeId, checked: boolean) => void;
}

export function TravelOptionsFieldset({
  travelOptions,
  budgetCurrency,
  onToggleMode
}: TravelOptionsFieldsetProps) {
  return (
    <fieldset>
      <legend>Travel Options Actually Available Today</legend>
      {TRAVEL_MODE_ORDER.map((modeId) => {
        const spec = TRAVEL_MODE_SPECS[modeId];
        const costLabel = formatCurrencyFromInr(spec.costInr, budgetCurrency);
        return (
          <label key={modeId} className="checkbox-item">
            <input
              type="checkbox"
              checked={travelOptions[modeId]}
              onChange={(e) => onToggleMode(modeId, e.target.checked)}
            />
            <span>
              {spec.label} ({costLabel})
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}

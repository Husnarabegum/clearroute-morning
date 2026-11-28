import {
  HOME_PURIFIER_LABELS,
  HOME_VENTILATION_LABELS
} from '../../shared/constants.js';
import type {
  HomePurifierType,
  HomeVentilationType
} from '../../shared/types.js';

interface HomeContextFieldsetProps {
  homePurifier: HomePurifierType;
  homeVentilation: HomeVentilationType;
  childHasAsthmaOrSensitivity: boolean;
  onChangePurifier: (value: HomePurifierType) => void;
  onChangeVentilation: (value: HomeVentilationType) => void;
  onChangeAsthma: (checked: boolean) => void;
}

export function HomeContextFieldset({
  homePurifier,
  homeVentilation,
  childHasAsthmaOrSensitivity,
  onChangePurifier,
  onChangeVentilation,
  onChangeAsthma
}: HomeContextFieldsetProps) {
  return (
    <fieldset>
      <legend>Home Indoor Air &amp; Health Context</legend>
      <div className="form-field">
        <label htmlFor="home-purifier">Air Filtration Equipment</label>
        <select
          id="home-purifier"
          value={homePurifier}
          onChange={(e) => onChangePurifier(e.target.value as HomePurifierType)}
        >
          {Object.entries(HOME_PURIFIER_LABELS).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </div>

      <div className="form-field">
        <label htmlFor="home-ventilation">Home Window / Entry Setup</label>
        <select
          id="home-ventilation"
          value={homeVentilation}
          onChange={(e) =>
            onChangeVentilation(e.target.value as HomeVentilationType)
          }
        >
          {Object.entries(HOME_VENTILATION_LABELS).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </div>

      <label className="checkbox-item mb-0">
        <input
          type="checkbox"
          checked={childHasAsthmaOrSensitivity}
          onChange={(e) => onChangeAsthma(e.target.checked)}
        />
        <span>
          Child has asthma or respiratory sensitivity (stricter 35.4 µg/m³ / US
          AQI 100 active-commute limit)
        </span>
      </label>
    </fieldset>
  );
}

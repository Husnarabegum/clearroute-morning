import type { PlanDiff } from '../../shared/types.js';

interface PlanComparisonDiffProps {
  diff: PlanDiff | null;
}

export function PlanComparisonDiff({ diff }: PlanComparisonDiffProps) {
  if (!diff || !diff.hasPreviousPlan) {
    return null;
  }

  return (
    <section
      className="diff-card"
      aria-labelledby="plan-diff-heading"
      aria-live="polite"
    >
      <div className="card-header-row">
        <h2 id="plan-diff-heading" className="m-0">
          Plan Comparison: What Changed &amp; What Stayed Relevant
        </h2>
        <span className="badge">UPDATED PLAN DIFF</span>
      </div>

      {diff.changedInputs.length > 0 && (
        <p className="mt-0">
          <strong>Input changed:</strong> {diff.changedInputs.join(' · ')}
        </p>
      )}

      <div className="diff-grid">
        <div className="impact-box">
          <h3>[CHANGED] What Changed</h3>
          {diff.whatChanged.length > 0 ? (
            <ul className="list-compact">
              {diff.whatChanged.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          ) : (
            <p>Selected travel mode and actions remained unchanged.</p>
          )}
        </div>

        <div className="impact-box">
          <h3>[STAYED RELEVANT] What Stayed Relevant</h3>
          <ul className="list-compact">
            {diff.whatStayedRelevant.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      </div>

      <p className="mt-md mb-0">
        <strong>Why:</strong> {diff.whyItChanged}
      </p>
    </section>
  );
}

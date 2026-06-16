// App-wide budget gauge (RSC). Shows confirmed spend (Σ budget_ledger) against
// total_budget_cents as a progress bar, with a faint "potential" overlay for
// not-yet-spent cart + pending. Owned-wardrobe items have NO price, so this only
// ever reflects the buy side. Uses pure money math from lib/format.
import { connection } from 'next/server';
import { getBudget } from '@/lib/queries';
import { formatCents } from '@/lib/format';

export async function BudgetHeader() {
  // Layout-level DB read: run per-request, not at build-time prerender.
  await connection();
  const { total_budget_cents, spent_cents, potential_cents } = await getBudget();

  const total = Math.max(total_budget_cents, 1);
  const spentPct = Math.min(100, (spent_cents / total) * 100);
  // Potential is layered on top of spent; clamp the combined width to 100%.
  const potentialPct = Math.min(100 - spentPct, (potential_cents / total) * 100);
  const remaining = total_budget_cents - spent_cents - potential_cents;

  return (
    <section
      aria-label="Budget"
      className="mx-auto max-w-5xl px-4 py-2.5"
    >
      <div className="flex items-baseline justify-between text-xs">
        <span className="text-muted-foreground">
          <span className="font-semibold tabular-nums text-foreground">
            {formatCents(spent_cents)}
          </span>{' '}
          spent
          {potential_cents > 0 ? (
            <>
              {' '}
              <span className="text-olive">
                +{formatCents(potential_cents)} pending
              </span>
            </>
          ) : null}
        </span>
        <span className="text-muted-foreground tabular-nums">
          of {formatCents(total_budget_cents)} ·{' '}
          <span
            className={
              remaining < 0
                ? 'font-semibold text-destructive'
                : 'font-medium text-foreground'
            }
          >
            {formatCents(remaining)} left
          </span>
        </span>
      </div>
      <div
        className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-secondary"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={total_budget_cents}
        aria-valuenow={spent_cents}
        aria-label="Spent vs budget"
      >
        <div className="flex h-full w-full">
          {/* Confirmed spend = navy; potential/pending = olive at low opacity. */}
          <div
            className="h-full bg-primary transition-all duration-500"
            style={{ width: `${spentPct}%` }}
          />
          <div
            className="h-full bg-olive/45 transition-all duration-500"
            style={{ width: `${potentialPct}%` }}
          />
        </div>
      </div>
    </section>
  );
}

export default BudgetHeader;

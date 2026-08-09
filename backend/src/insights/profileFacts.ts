import type { Period } from './period.js';
import type { FinancialProfile } from '../repositories/profileRepository.js';

export type CategorySpend = { category: string | null; total: number; count: number };

export type BudgetLine = {
  category: string;
  budget: number;
  spent: number;
  percentUsed: number;
  overBy: number | null;
};

export type DebtPlan = {
  label: string;
  amount: number;
  targetDate: string;
  monthsRemaining: number;
  perMonthNeeded: number;
};

export type ProfileFacts = {
  ceiling: number;
  /** Non-rent spend: fixed obligations are excluded because the ceiling excludes them. */
  spendAgainstCeiling: number;
  ceilingPercentUsed: number;
  ceilingExceeded: boolean;
  ceilingRemaining: number;
  excludedFromCeiling: { category: string; total: number }[];
  daysElapsed: number;
  daysTotal: number;
  daysRemaining: number;
  budgetLines: BudgetLine[];
  unbudgetedSpend: { category: string; total: number }[];
  debtPlans: DebtPlan[];
  debtsWithoutTarget: { label: string; amount: number }[];
  receivablesTotal: number;
  savingsBalance: number;
};

const round2 = (n: number) => Math.round(n * 100) / 100;
const pct = (part: number, whole: number) => (whole === 0 ? 0 : Math.round((part / whole) * 100));

const daysInclusive = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;

/** Whole months from `asOf` to `target`, floored at 0. */
export function monthsUntil(asOf: string, target: string): number {
  const a = new Date(asOf);
  const b = new Date(target);
  const months =
    (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth());
  // Partial month doesn't count if the target day-of-month has already passed.
  const adjusted = b.getUTCDate() < a.getUTCDate() ? months - 1 : months;
  return Math.max(0, adjusted);
}

/**
 * Everything the model would otherwise have to estimate, computed as arithmetic.
 * Same reasoning as grounding comparisons on categoryTotals: a percentage the
 * model works out itself is a number it can get wrong.
 */
export function computeProfileFacts(
  profile: FinancialProfile,
  period: Period,
  spend: CategorySpend[],
  asOf: string,
): ProfileFacts {
  const fixedCategories = new Set(Object.keys(profile.fixed_monthly_obligations));

  const excludedFromCeiling = spend
    .filter((s) => s.category !== null && fixedCategories.has(s.category))
    .map((s) => ({ category: s.category as string, total: round2(s.total) }));

  const spendAgainstCeiling = round2(
    spend
      .filter((s) => s.category === null || !fixedCategories.has(s.category))
      .reduce((sum, s) => sum + s.total, 0),
  );

  const budgetLines: BudgetLine[] = Object.entries(profile.category_budgets).map(
    ([category, budget]) => {
      const spent = round2(spend.find((s) => s.category === category)?.total ?? 0);
      return {
        category,
        budget,
        spent,
        percentUsed: pct(spent, budget),
        overBy: spent > budget ? round2(spent - budget) : null,
      };
    },
  );

  const budgeted = new Set(Object.keys(profile.category_budgets));
  const unbudgetedSpend = spend
    .filter(
      (s) => s.category !== null && !budgeted.has(s.category) && !fixedCategories.has(s.category),
    )
    .map((s) => ({ category: s.category as string, total: round2(s.total) }));

  const debtPlans: DebtPlan[] = profile.debts
    .filter((d): d is typeof d & { target_date: string } => d.target_date !== null)
    .map((d) => {
      const monthsRemaining = monthsUntil(asOf, d.target_date);
      return {
        label: d.label,
        amount: d.amount,
        targetDate: d.target_date,
        monthsRemaining,
        // Whole remaining balance if the deadline has passed — not a divide-by-zero.
        perMonthNeeded: monthsRemaining === 0 ? round2(d.amount) : round2(d.amount / monthsRemaining),
      };
    });

  const daysTotal = daysInclusive(period.from, period.to);
  const daysElapsed = Math.min(daysTotal, daysInclusive(period.from, asOf));

  return {
    ceiling: profile.monthly_budget_ceiling,
    spendAgainstCeiling,
    ceilingPercentUsed: pct(spendAgainstCeiling, profile.monthly_budget_ceiling),
    ceilingExceeded: spendAgainstCeiling > profile.monthly_budget_ceiling,
    ceilingRemaining: round2(profile.monthly_budget_ceiling - spendAgainstCeiling),
    excludedFromCeiling,
    daysElapsed,
    daysTotal,
    daysRemaining: Math.max(0, daysTotal - daysElapsed),
    budgetLines,
    unbudgetedSpend,
    debtPlans,
    debtsWithoutTarget: profile.debts
      .filter((d) => d.target_date === null)
      .map((d) => ({ label: d.label, amount: d.amount })),
    receivablesTotal: round2(profile.receivables.reduce((s, r) => s + r.amount, 0)),
    savingsBalance: profile.savings_balance,
  };
}

/** Rendered as pre-computed facts. The model quotes these; it never derives them. */
export function formatProfileFacts(f: ProfileFacts): string {
  const lines: string[] = [];

  lines.push(
    `Monthly budget ceiling: ${f.ceiling.toFixed(2)} (a HARD ceiling, and it excludes ` +
      `fixed obligations such as rent).`,
  );
  lines.push(
    `Spend counting against the ceiling this month: ${f.spendAgainstCeiling.toFixed(2)} ` +
      `= ${f.ceilingPercentUsed}% of the ceiling.`,
  );
  lines.push(
    f.ceilingExceeded
      ? `THE CEILING HAS BEEN EXCEEDED, by ${Math.abs(f.ceilingRemaining).toFixed(2)}.`
      : `Still within the ceiling, with ${f.ceilingRemaining.toFixed(2)} left.`,
  );
  if (f.excludedFromCeiling.length > 0) {
    lines.push(
      `Excluded from that figure (fixed obligations): ` +
        f.excludedFromCeiling.map((e) => `${e.category} ${e.total.toFixed(2)}`).join(', ') + '.',
    );
  }

  lines.push(`Day ${f.daysElapsed} of ${f.daysTotal}; ${f.daysRemaining} days remaining.`);

  lines.push('Per-category budgets:');
  for (const b of f.budgetLines) {
    lines.push(
      `- ${b.category}: spent ${b.spent.toFixed(2)} of ${b.budget.toFixed(2)} = ${b.percentUsed}%` +
        (b.overBy !== null ? ` — OVER by ${b.overBy.toFixed(2)}` : ''),
    );
  }
  if (f.unbudgetedSpend.length > 0) {
    lines.push(
      `Spending in categories with no budget set: ` +
        f.unbudgetedSpend.map((u) => `${u.category} ${u.total.toFixed(2)}`).join(', ') + '.',
    );
  }

  for (const d of f.debtPlans) {
    lines.push(
      `Debt "${d.label}": ${d.amount.toFixed(2)} outstanding, target ${d.targetDate}, ` +
        `${d.monthsRemaining} months remaining, ${d.perMonthNeeded.toFixed(2)} per month needed to clear it.`,
    );
  }
  for (const d of f.debtsWithoutTarget) {
    lines.push(`Debt "${d.label}": ${d.amount.toFixed(2)} outstanding, no target date set.`);
  }

  lines.push(`Money owed to them by others: ${f.receivablesTotal.toFixed(2)}.`);
  lines.push(
    `Savings balance: ${f.savingsBalance.toFixed(2)}. This figure is entered manually by the ` +
      `user. There is no bank or savings-account connection, so do not describe it as detected, ` +
      `tracked, synced, or observed from transactions, and do not comment on changes to it.`,
  );

  return lines.join('\n');
}

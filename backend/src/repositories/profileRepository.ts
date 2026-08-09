import { db } from '../db.js';

export type Debt = { label: string; amount: number; target_date: string | null };
export type Receivable = { label: string; amount: number };

export type FinancialProfile = {
  /** HARD ceiling on non-rent monthly spend — insights may say "over budget", not just "above target". */
  monthly_budget_ceiling: number;
  category_budgets: Record<string, number>;
  fixed_monthly_obligations: Record<string, number>;
  debts: Debt[];
  receivables: Receivable[];
  /** Manually maintained. There is no savings-account integration. */
  savings_balance: number;
  updated_at?: string;
};

const DEFAULTS: FinancialProfile = {
  monthly_budget_ceiling: 500,
  category_budgets: { travel: 100, groceries: 250, takeaway: 125, fitness: 20, subscriptions: 100 },
  fixed_monthly_obligations: { rent: 600 },
  debts: [
    { label: 'Personal loan', amount: 3000, target_date: null },
    { label: 'Back-rent 2025', amount: 4000, target_date: '2027-02-01' },
  ],
  receivables: [{ label: 'Owed by friends', amount: 248 }],
  savings_balance: 1800,
};

const selectStmt = db.prepare(`SELECT * FROM financial_profile WHERE id = 1`);

const upsertStmt = db.prepare(`
  INSERT INTO financial_profile
    (id, monthly_budget_ceiling, category_budgets, fixed_monthly_obligations,
     debts, receivables, savings_balance, updated_at)
  VALUES
    (1, @monthly_budget_ceiling, @category_budgets, @fixed_monthly_obligations,
     @debts, @receivables, @savings_balance, strftime('%Y-%m-%dT%H:%M:%SZ','now'))
  ON CONFLICT(id) DO UPDATE SET
    monthly_budget_ceiling    = excluded.monthly_budget_ceiling,
    category_budgets          = excluded.category_budgets,
    fixed_monthly_obligations = excluded.fixed_monthly_obligations,
    debts                     = excluded.debts,
    receivables               = excluded.receivables,
    savings_balance           = excluded.savings_balance,
    updated_at                = excluded.updated_at
`);

type Row = {
  monthly_budget_ceiling: number;
  category_budgets: string;
  fixed_monthly_obligations: string;
  debts: string;
  receivables: string;
  savings_balance: number;
  updated_at: string;
};

const hydrate = (r: Row): FinancialProfile => ({
  monthly_budget_ceiling: r.monthly_budget_ceiling,
  category_budgets: JSON.parse(r.category_budgets),
  fixed_monthly_obligations: JSON.parse(r.fixed_monthly_obligations),
  debts: JSON.parse(r.debts),
  receivables: JSON.parse(r.receivables),
  savings_balance: r.savings_balance,
  updated_at: r.updated_at,
});

const write = (p: FinancialProfile) =>
  upsertStmt.run({
    monthly_budget_ceiling: p.monthly_budget_ceiling,
    category_budgets: JSON.stringify(p.category_budgets),
    fixed_monthly_obligations: JSON.stringify(p.fixed_monthly_obligations),
    debts: JSON.stringify(p.debts),
    receivables: JSON.stringify(p.receivables),
    savings_balance: p.savings_balance,
  });

// Seed the single row on first load so callers never deal with "no profile yet".
if (selectStmt.get() === undefined) write(DEFAULTS);

export const profileRepository = {
  get(): FinancialProfile {
    return hydrate(selectStmt.get() as Row);
  },

  save(p: FinancialProfile): FinancialProfile {
    write(p);
    return this.get();
  },
};

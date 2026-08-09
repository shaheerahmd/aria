CREATE TABLE IF NOT EXISTS transactions (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  raw_input          TEXT NOT NULL,
  amount             REAL NOT NULL,
  currency           TEXT DEFAULT 'GBP',
  merchant           TEXT,
  category           TEXT,
  transaction_date   TEXT,
  extraction_attempt INTEGER,
  created_at         TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE IF NOT EXISTS traces (
  id                     INTEGER PRIMARY KEY AUTOINCREMENT,
  call_type              TEXT NOT NULL,
  prompt                 TEXT NOT NULL,
  response               TEXT,
  latency_ms             INTEGER,
  success                INTEGER,
  related_transaction_id INTEGER REFERENCES transactions(id),
  created_at             TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- Facts ARIA is told, not facts it detects. Single row, id pinned to 1.
--
-- debts, receivables, category_budgets and fixed_monthly_obligations are stored
-- as JSON in one row rather than normalised child tables, because one person has
-- a handful of each and a join table would be schema work with no payoff.
-- ponytail: upgrade trigger is the moment the person wants to edit or close out
-- individual debts one at a time through the UI — that needs stable per-debt ids,
-- which is when these become real tables.
CREATE TABLE IF NOT EXISTS financial_profile (
  id                        INTEGER PRIMARY KEY CHECK (id = 1),
  monthly_budget_ceiling    REAL NOT NULL,
  category_budgets          TEXT NOT NULL,
  fixed_monthly_obligations TEXT NOT NULL,
  debts                     TEXT NOT NULL,
  receivables               TEXT NOT NULL,
  savings_balance           REAL NOT NULL,
  updated_at                TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE IF NOT EXISTS insights (
  id                        INTEGER PRIMARY KEY AUTOINCREMENT,
  insight_text              TEXT NOT NULL,
  retrieved_transaction_ids TEXT,
  trace_id                  INTEGER REFERENCES traces(id),
  period                    TEXT,
  created_at                TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

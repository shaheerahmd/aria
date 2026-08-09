import { SourceIcon } from './Icons'

export type BudgetLine = {
  category: string
  budget: number
  spent: number
  percentUsed: number
  overBy: number | null
}

export type PeriodStats = {
  periodLabel: string
  spent: number
  previousSpent: number
  delta: number
  deltaPercent: number | null
  daysElapsed: number
  daysTotal: number
  daysRemaining: number
  facts: {
    ceiling: number
    spendAgainstCeiling: number
    ceilingPercentUsed: number
    ceilingExceeded: boolean
    ceilingRemaining: number
    budgetLines: BudgetLine[]
    debtPlans: { label: string; monthsRemaining: number; perMonthNeeded: number }[]
  } | null
}

export type Grounding = {
  id: number
  amount: number
  currency: string
  merchant: string | null
  category: string | null
  transaction_date: string
  raw_input: string
}

export type InsightResult =
  | {
      status: 'ok'
      insight: string
      groundedIn: Grounding[]
      traceId: number
      insightId: number
      cached: boolean
      stats?: PeriodStats
      anomalies?: string[]
    }
  | { status: 'no_data'; message: string; anomalies?: string[] }

const gbp = (n: number) => `£${n.toFixed(2)}`

/* The signature element inside prose: amounts and percentages render in
   mono/tabular figures even mid-sentence. */
const FIGURE = /((?:£|GBP\s?)\s?\d[\d,]*(?:\.\d+)?|\d+(?:\.\d+)?%)/g

function Figures({ text }: { text: string }) {
  return (
    <>
      {text.split(FIGURE).map((part, i) =>
        i % 2 === 1 ? (
          <span key={i} className="data">
            {part}
          </span>
        ) : (
          part
        ),
      )}
    </>
  )
}

function Stat({ label, value, over }: { label: string; value: string; over?: boolean }) {
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <span className={`stat-value ${over ? 'stat-over' : ''}`}>{value}</span>
    </div>
  )
}

function Flags({ flags }: { flags: string[] }) {
  if (flags.length === 0) return null
  return (
    <ul className="flags">
      {flags.map((f, i) => (
        <li key={i}>
          <Figures text={f} />
        </li>
      ))}
    </ul>
  )
}

export function InsightCard({
  result,
  busy,
  busyLabel,
}: {
  result: InsightResult | null
  busy: boolean
  busyLabel: string
}) {
  if (busy) {
    return (
      <p className="status status-muted">
        <span className="spinner" /> {busyLabel}
      </p>
    )
  }
  if (!result) return null

  if (result.status === 'no_data') {
    return (
      <div className="fade-in">
        <Flags flags={result.anomalies ?? []} />
        <p className="status status-muted">{result.message}</p>
      </div>
    )
  }

  const { stats } = result
  const facts = stats?.facts ?? null

  return (
    <div className="card fade-in">
      {stats && (
        <div className="stat-row">
          <Stat label="Spent this period" value={gbp(stats.spent)} />
          <Stat
            label="vs previous"
            value={
              stats.previousSpent === 0
                ? 'no prior data'
                : `${stats.delta >= 0 ? '+' : '−'}${gbp(Math.abs(stats.delta))}` +
                  (stats.deltaPercent === null ? '' : ` (${stats.deltaPercent}%)`)
            }
            over={stats.delta > 0}
          />
          <Stat
            label="Time remaining"
            value={`${stats.daysRemaining} of ${stats.daysTotal} days`}
          />
          {facts && (
            <Stat
              label="Budget ceiling"
              value={`${facts.ceilingPercentUsed}% of ${gbp(facts.ceiling)}`}
              over={facts.ceilingExceeded}
            />
          )}
        </div>
      )}

      {/* Anomalies get their own banner rather than being buried in the prose. */}
      <Flags flags={result.anomalies ?? []} />

      {facts?.ceilingExceeded && (
        <ul className="flags">
          <li>
            Over the {gbp(facts.ceiling)} monthly ceiling by{' '}
            <span className="data">{gbp(Math.abs(facts.ceilingRemaining))}</span>.
          </li>
        </ul>
      )}

      <p className="insight-text">
        <Figures text={result.insight} />
      </p>

      {facts && facts.budgetLines.length > 0 && (
        <div className="budget-bars">
          {facts.budgetLines.map((b) => (
            <div className="budget-line" key={b.category}>
              <span>{b.category}</span>
              <span className="meter">
                <span
                  className={`meter-fill ${b.overBy !== null ? 'meter-fill-over' : ''}`}
                  style={{ width: `${Math.min(100, b.percentUsed)}%` }}
                />
              </span>
              <span className={b.overBy !== null ? 'stat-over' : undefined}>
                {gbp(b.spent)}/{gbp(b.budget)}
              </span>
            </div>
          ))}
          {facts.debtPlans.map((d) => (
            <div className="budget-line" key={d.label}>
              <span>{d.label}</span>
              <span />
              <span>
                {gbp(d.perMonthNeeded)}/mo × {d.monthsRemaining}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Collapsed by default — available when you want to audit it, not in the way. */}
      <details className="sources">
        <summary>
          <SourceIcon />
          Sourced from {result.groundedIn.length} transaction
          {result.groundedIn.length === 1 ? '' : 's'} · trace #{result.traceId}
          {result.cached && <span className="cached-note">cached</span>}
        </summary>
        <ul className="chips">
          {result.groundedIn.map((t) => (
            <li key={t.id} className="chip" title={t.raw_input}>
              <span className="chip-id">#{t.id}</span> {t.transaction_date} · {t.currency}{' '}
              {t.amount.toFixed(2)} · {t.category ?? 'uncategorised'}
            </li>
          ))}
        </ul>
      </details>
    </div>
  )
}

import { useEffect, useState } from 'react'

type Profile = {
  monthly_budget_ceiling: number
  category_budgets: Record<string, number>
  fixed_monthly_obligations: Record<string, number>
  debts: { label: string; amount: number; target_date: string | null }[]
  receivables: { label: string; amount: number }[]
  savings_balance: number
  updated_at?: string
}

const num = (v: string) => (v.trim() === '' ? 0 : Number(v))

/**
 * Edit the facts ARIA reasons from. A plain form on purpose — these figures are
 * used as exact inputs to budget arithmetic, so they want a deliberate edit, not
 * a natural-language guess at what the user meant.
 */
export function Settings() {
  const [p, setP] = useState<Profile | null>(null)
  const [status, setStatus] = useState<{ text: string; kind: 'ok' | 'error' } | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    fetch('/api/profile')
      .then((r) => r.json())
      .then(setP)
      .catch((e) => setStatus({ text: `Couldn't load: ${e.message}`, kind: 'error' }))
  }, [])

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (!p) return
    setSaving(true)
    setStatus(null)
    try {
      const res = await fetch('/api/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(p),
      })
      const data = await res.json()
      if (!res.ok) {
        setStatus({ text: data.error ?? 'Save failed', kind: 'error' })
      } else {
        setP(data)
        setStatus({ text: 'Saved. New insights will use these figures.', kind: 'ok' })
      }
    } catch (err) {
      setStatus({ text: `Save failed: ${(err as Error).message}`, kind: 'error' })
    } finally {
      setSaving(false)
    }
  }

  if (!p) {
    return (
      <p className="status status-muted">
        <span className="spinner" /> Loading profile…
      </p>
    )
  }

  return (
    <form onSubmit={save}>
      <div className="form-grid">
        <label htmlFor="ceiling">Monthly budget ceiling (excludes rent)</label>
        <input
          id="ceiling"
          type="text"
          inputMode="decimal"
          value={p.monthly_budget_ceiling}
          onChange={(e) => setP({ ...p, monthly_budget_ceiling: num(e.target.value) })}
        />

        <label htmlFor="savings">Savings balance (entered manually)</label>
        <input
          id="savings"
          type="text"
          inputMode="decimal"
          value={p.savings_balance}
          onChange={(e) => setP({ ...p, savings_balance: num(e.target.value) })}
        />
      </div>

      <p className="subhead">Category budgets</p>
      <div className="form-grid">
        {Object.entries(p.category_budgets).map(([k, v]) => (
          <Row
            key={k}
            id={`cb-${k}`}
            label={k}
            value={v}
            onChange={(n) => setP({ ...p, category_budgets: { ...p.category_budgets, [k]: n } })}
          />
        ))}
      </div>

      <p className="subhead">Fixed monthly obligations</p>
      <div className="form-grid">
        {Object.entries(p.fixed_monthly_obligations).map(([k, v]) => (
          <Row
            key={k}
            id={`fo-${k}`}
            label={k}
            value={v}
            onChange={(n) =>
              setP({ ...p, fixed_monthly_obligations: { ...p.fixed_monthly_obligations, [k]: n } })
            }
          />
        ))}
      </div>

      <p className="subhead">Debts</p>
      {p.debts.map((d, i) => (
        <div className="row-inline" key={i}>
          <span className="label-text">
            {d.label}
            {d.target_date && <span className="data"> by {d.target_date}</span>}
          </span>
          <input
            type="text"
            inputMode="decimal"
            aria-label={`${d.label} amount`}
            value={d.amount}
            onChange={(e) => {
              const debts = [...p.debts]
              debts[i] = { ...d, amount: num(e.target.value) }
              setP({ ...p, debts })
            }}
          />
        </div>
      ))}

      <p className="subhead">Owed to you</p>
      {p.receivables.map((r, i) => (
        <div className="row-inline" key={i}>
          <span className="label-text">{r.label}</span>
          <input
            type="text"
            inputMode="decimal"
            aria-label={`${r.label} amount`}
            value={r.amount}
            onChange={(e) => {
              const receivables = [...p.receivables]
              receivables[i] = { ...r, amount: num(e.target.value) }
              setP({ ...p, receivables })
            }}
          />
        </div>
      ))}

      <p className="status">
        <button type="submit" className="btn-primary" disabled={saving}>
          {saving && <span className="spinner" />}
          {saving ? 'Saving…' : 'Save profile'}
        </button>
      </p>
      {status && (
        <p className={`status fade-in ${status.kind === 'error' ? 'status-error' : 'status-muted'}`}>
          {status.text}
        </p>
      )}
    </form>
  )
}

function Row({
  id,
  label,
  value,
  onChange,
}: {
  id: string
  label: string
  value: number
  onChange: (n: number) => void
}) {
  return (
    <>
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="text"
        inputMode="decimal"
        value={value}
        onChange={(e) => onChange(num(e.target.value))}
      />
    </>
  )
}

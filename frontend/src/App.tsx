import { useCallback, useEffect, useState } from 'react'
import { CategoryPill } from './CategoryPill'
import { DeleteIcon, MicIcon, SendIcon, StopIcon } from './Icons'
import { InsightCard, type InsightResult } from './InsightCard'
import { Settings } from './Settings'
import { useVoiceInput } from './useVoiceInput'

type Transaction = {
  id: number
  raw_input: string
  amount: number
  currency: string
  merchant: string | null
  category: string | null
  transaction_date: string
  extraction_attempt: number
}

type PeriodKind = 'day' | 'week' | 'month'
const PERIODS: PeriodKind[] = ['day', 'week', 'month']
const PAGE = 10

export default function App() {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<{ text: string; kind: 'ok' | 'error' | 'muted' } | null>(null)
  const [transactions, setTransactions] = useState<Transaction[]>([])
  const [categories, setCategories] = useState<string[]>([])
  const [showAll, setShowAll] = useState(false)
  const [rowBusy, setRowBusy] = useState<number | null>(null)

  const [question, setQuestion] = useState('')
  const [asking, setAsking] = useState(false)
  const [answer, setAnswer] = useState<InsightResult | null>(null)

  const [period, setPeriod] = useState<PeriodKind>('month')
  const [periodBusy, setPeriodBusy] = useState(false)
  const [periodInsight, setPeriodInsight] = useState<InsightResult | null>(null)

  const voice = useVoiceInput((transcript) => setText(transcript))

  const load = () =>
    fetch('/api/transactions')
      .then((r) => r.json())
      .then(setTransactions)

  useEffect(() => {
    load()
    fetch('/api/transactions/categories')
      .then((r) => r.json())
      .then(setCategories)
      .catch(() => setCategories([]))
  }, [])

  const loadPeriodInsight = useCallback(async (kind: PeriodKind) => {
    setPeriodBusy(true)
    setPeriodInsight(null)
    try {
      const res = await fetch(`/api/insights/period/${kind}`)
      setPeriodInsight(await res.json())
    } catch (err) {
      setPeriodInsight({ status: 'no_data', message: `Couldn't load: ${(err as Error).message}` })
    } finally {
      setPeriodBusy(false)
    }
  }, [])

  useEffect(() => {
    loadPeriodInsight(period)
  }, [period, loadPeriodInsight])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setStatus(null)
    try {
      const res = await fetch('/api/transactions/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      })
      const data = await res.json()

      if (data.status === 'ok') {
        setText('')
        setStatus({ text: data.attempts === 2 ? 'Logged — took a retry' : 'Logged', kind: 'ok' })
        await load()
      } else if (data.status === 'no_spend') {
        setStatus({ text: 'Nothing to log here', kind: 'muted' })
      } else {
        setStatus({
          text: `Couldn't understand that — ${data.error ?? 'extraction failed'}`,
          kind: 'error',
        })
      }
    } catch (err) {
      setStatus({ text: `Request failed: ${(err as Error).message}`, kind: 'error' })
    } finally {
      setBusy(false)
    }
  }

  async function ask(e: React.FormEvent) {
    e.preventDefault()
    setAsking(true)
    setAnswer(null)
    try {
      const res = await fetch('/api/insights', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: question }),
      })
      setAnswer(await res.json())
    } catch (err) {
      setAnswer({ status: 'no_data', message: `Request failed: ${(err as Error).message}` })
    } finally {
      setAsking(false)
    }
  }

  async function setCategory(id: number, category: string) {
    setRowBusy(id)
    try {
      const res = await fetch(`/api/transactions/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category }),
      })
      if (!res.ok) throw new Error((await res.json()).error ?? 'update failed')
      setStatus({ text: `#${id} recategorised as ${category}`, kind: 'muted' })
      await load()
    } catch (err) {
      setStatus({ text: `Couldn't update #${id}: ${(err as Error).message}`, kind: 'error' })
    } finally {
      setRowBusy(null)
    }
  }

  async function deleteRow(t: Transaction) {
    // Irreversible, same gate as Clear history.
    const ok = confirm(
      `Permanently delete #${t.id} — ${t.currency} ${t.amount.toFixed(2)} on ${t.transaction_date}` +
        `${t.merchant ? ` at ${t.merchant}` : ''}?\n\n"${t.raw_input}"\n\nThis cannot be undone.`,
    )
    if (!ok) return

    setRowBusy(t.id)
    try {
      const res = await fetch(`/api/transactions/${t.id}`, { method: 'DELETE' })
      if (!res.ok) throw new Error((await res.json()).error ?? 'delete failed')
      setStatus({ text: `Deleted #${t.id}`, kind: 'muted' })
      await load()
    } catch (err) {
      setStatus({ text: `Couldn't delete #${t.id}: ${(err as Error).message}`, kind: 'error' })
    } finally {
      setRowBusy(null)
    }
  }

  async function clearHistory() {
    const n = transactions.length
    const ok = confirm(
      `This will permanently delete all ${n} transaction${n === 1 ? '' : 's'}, ` +
        `along with every trace and insight.\n\nThis cannot be undone. Are you sure?`,
    )
    if (!ok) return

    setBusy(true)
    try {
      await fetch('/api/history', { method: 'DELETE' })
      setStatus({ text: `History cleared — ${n} deleted`, kind: 'muted' })
      setAnswer(null)
      await load()
      await loadPeriodInsight(period)
    } catch (err) {
      setStatus({ text: `Clear failed: ${(err as Error).message}`, kind: 'error' })
    } finally {
      setBusy(false)
    }
  }

  const visible = showAll ? transactions : transactions.slice(0, PAGE)
  const hidden = transactions.length - visible.length

  return (
    <main>
      <h1>ARIA</h1>
      <p className="tagline">Say what you spent. It lands as a clean row.</p>

      <section>
        <h2>Log a spend</h2>
        <form className="field" onSubmit={submit}>
          <input
            type="text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="spent £5 on crisps"
            maxLength={500}
            disabled={busy}
            aria-label="Describe a spend"
          />
          {voice.supported && (
            <button
              type="button"
              className="btn-secondary btn-icon"
              onClick={voice.toggle}
              disabled={busy}
              aria-label={voice.listening ? 'Stop listening' : 'Speak instead of typing'}
            >
              {voice.listening ? <StopIcon /> : <MicIcon />}
            </button>
          )}
          <button type="submit" className="btn-primary" disabled={busy || text.trim() === ''}>
            {busy ? <span className="spinner" /> : <SendIcon />}
            {busy ? 'Thinking…' : 'Log it'}
          </button>
        </form>

        {voice.listening && (
          <p className="status status-muted fade-in">
            <span className="spinner" /> Listening…
          </p>
        )}
        {voice.error && <p className="status status-error fade-in">{voice.error}</p>}
        {status && (
          <p
            className={`status fade-in ${
              status.kind === 'error' ? 'status-error' : status.kind === 'muted' ? 'status-muted' : ''
            }`}
          >
            {status.text}
          </p>
        )}
      </section>

      <section>
        <h2>Ask ARIA</h2>
        <form className="field" onSubmit={ask}>
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="how's my spending on takeaways?"
            maxLength={300}
            disabled={asking}
            aria-label="Ask a question about your spending"
          />
          <button type="submit" className="btn-primary" disabled={asking || question.trim() === ''}>
            {asking ? <span className="spinner" /> : <SendIcon />}
            {asking ? 'Thinking…' : 'Ask'}
          </button>
        </form>
        <InsightCard result={answer} busy={asking} busyLabel="Retrieving and generating…" />
      </section>

      <section>
        <h2>This {period}</h2>
        <div className="tabs" role="group" aria-label="Insight period">
          {PERIODS.map((k) => (
            <button
              key={k}
              type="button"
              className={`tab ${k === period ? 'tab-active' : ''}`}
              onClick={() => setPeriod(k)}
              disabled={periodBusy}
              aria-pressed={k === period}
            >
              {k}
            </button>
          ))}
        </div>
        <InsightCard result={periodInsight} busy={periodBusy} busyLabel="Summarising the period…" />
      </section>

      <section>
        <div className="section-head">
          <h2>Transactions</h2>
          <span className="count">
            {transactions.length} row{transactions.length === 1 ? '' : 's'}
          </span>
        </div>

        {transactions.length === 0 ? (
          <p className="empty">Nothing logged yet.</p>
        ) : (
          <>
            <table className="ledger">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Merchant</th>
                  <th>Category</th>
                  <th className="th-amount">Amount</th>
                  <th className="th-attempt" title="Which extraction attempt produced this row">
                    Try
                  </th>
                  <th className="col-actions" />
                </tr>
              </thead>
              <tbody>
                {visible.map((t) => (
                  <tr
                    key={t.id}
                    title={t.raw_input}
                    className={t.category === null ? 'row-needs-review' : undefined}
                  >
                    <td className="data">{t.transaction_date}</td>
                    <td className="col-merchant">{t.merchant ?? '—'}</td>
                    <td>
                      <CategoryPill
                        category={t.category}
                        options={categories}
                        disabled={rowBusy === t.id}
                        onChange={(next) => setCategory(t.id, next)}
                      />
                    </td>
                    <td className="col-amount data">
                      <span className="currency">{t.currency}</span> {t.amount.toFixed(2)}
                    </td>
                    <td
                      className={`col-attempt data ${t.extraction_attempt === 2 ? 'attempt-retry' : ''}`}
                    >
                      {t.extraction_attempt}
                    </td>
                    <td className="col-actions">
                      <button
                        type="button"
                        className="row-delete"
                        onClick={() => deleteRow(t)}
                        disabled={rowBusy === t.id}
                        aria-label={`Delete transaction #${t.id}`}
                        title={`Delete #${t.id}`}
                      >
                        <DeleteIcon />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {hidden > 0 && (
              <p className="show-more">
                <button type="button" className="btn-secondary" onClick={() => setShowAll(true)}>
                  Show {hidden} more
                </button>
              </p>
            )}
            {showAll && transactions.length > PAGE && (
              <p className="show-more">
                <button type="button" className="btn-secondary" onClick={() => setShowAll(false)}>
                  Show fewer
                </button>
              </p>
            )}

            <p className="status">
              <button type="button" className="btn-danger" onClick={clearHistory} disabled={busy}>
                <DeleteIcon />
                Clear history
              </button>
            </p>
          </>
        )}
      </section>

      <section>
        <h2>Your financial profile</h2>
        <p className="tagline">
          The facts ARIA reasons from. Nothing here is detected from your transactions.
        </p>
        <Settings />
      </section>
    </main>
  )
}

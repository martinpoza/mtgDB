import { useState, type FormEvent } from 'react'
import { api, CONDITIONS, FINISHES, plural, type Deck, type ListedCard } from './api'
import { Dialog } from './Dialog'

const EXAMPLE = `4 Lightning Bolt
2 Counterspell (MH2) 267
1 Sol Ring (C21) 263 *F*`

/** Adds many cards at once: paste or open a list, check what was understood, add. */
export function ImportDialog({ decks, initialDeck, onImported, onClose }: {
  decks: Deck[]
  initialDeck: string
  onImported: (message: string) => void
  onClose: () => void
}) {
  const [text, setText] = useState('')
  const [deck, setDeck] = useState(initialDeck)
  const [rows, setRows] = useState<ListedCard[] | null>(null)
  const [useSingles, setUseSingles] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const items = rows?.filter((r) => !r.problem) ?? []
  const problems = rows?.filter((r) => r.problem) ?? []
  const total = items.reduce((sum, r) => sum + r.quantity, 0)
  const haveSingles = !!deck && items.some((r) => r.singles)

  async function openFile(file: File | undefined) {
    if (!file) return
    const bytes = await file.arrayBuffer()
    try {
      setText(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    } catch { // Excel on Windows does not always save UTF-8.
      setText(new TextDecoder('windows-1252').decode(bytes))
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      if (!rows) {
        const read = await api<ListedCard[]>('/import/read', 'POST', { text })
        if (read.length) setRows(read)
        else setError('There are no cards in this list.')
      } else {
        const { added, moved } = await api<{ added: number; moved: number }>('/import', 'POST', {
          items, use_singles: haveSingles && useSingles,
          deck_id: decks.find((d) => d.name === deck)?.id ?? null,
        })
        const to = deck || 'your singles'
        onImported([added && `Added ${plural(added, 'new card')} to ${to}.`,
          moved && `Moved ${plural(moved, 'single')} to ${to}.`].filter(Boolean).join(' '))
      }
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const change = (row: ListedCard, quantity: number) =>
    setRows(rows!.map((r) => (r === row ? { ...r, quantity } : r)))

  return (
    <Dialog title="Import a list" onClose={onClose}>
      <form onSubmit={submit}>
        <label>Add the cards to
          <select value={deck} onChange={(e) => setDeck(e.target.value)}>
            <option value="">Singles, not in a deck</option>
            {decks.map((d) => <option key={d.id}>{d.name}</option>)}
          </select>
        </label>
        {!rows ? (
          <>
            <label>One card per line, or a CSV from another app
              <textarea data-autofocus required rows={10} maxLength={1_000_000} placeholder={EXAMPLE} value={text}
                onChange={(e) => setText(e.target.value)} />
            </label>
            <label>Or open a text or CSV file
              <input type="file" accept=".csv,.txt,.dec,text/csv,text/plain" onChange={(e) => openFile(e.target.files?.[0])} />
            </label>
          </>
        ) : (
          <>
            {problems.length > 0 && (
              <div className="problems" role="alert">
                <p className="error">{plural(problems.length, 'line')} will be left out. Go back to correct {problems.length === 1 ? 'it' : 'them'}.</p>
                <ul>{problems.map((r, i) => <li key={i}>{r.line}<small>{r.problem}</small></li>)}</ul>
              </div>
            )}
            {haveSingles && (
              <label className="check">
                <input type="checkbox" checked={useSingles} onChange={(e) => setUseSingles(e.target.checked)} />
                <span>Use the singles I already have
                  <small>Moves them into the deck and adds only the copies that are missing</small></span>
              </label>
            )}
            <ul className="review">
              {rows.map((r, i) => !r.problem && (
                <li key={i}>
                  {r.image && <img src={r.image.replace('/normal/', '/small/')} alt="" loading="lazy" />}
                  <span>{r.name}
                    <small>{[
                      r.card_id ? `${r.set_code.toUpperCase()} ${r.collector_number}` : 'Edition to check',
                      r.finish !== 'nonfoil' && FINISHES[r.finish], r.condition !== 'NM' && CONDITIONS[r.condition],
                      r.lang === 'es' && 'Spanish', haveSingles && r.singles > 0 && plural(r.singles, 'single'),
                    ].filter(Boolean).join(', ')}</small>
                    {r.note && <small className="note">{r.note}</small>}
                  </span>
                  <input type="number" min={1} max={9999} required aria-label={`Copies of ${r.name}`}
                    value={r.quantity || ''} onChange={(e) => change(r, e.target.valueAsNumber || 0)} />
                  <button type="button" className="quiet" aria-label={`Leave out ${r.name}`}
                    onClick={() => setRows(rows.filter((x) => x !== r))}>Remove</button>
                </li>
              ))}
            </ul>
          </>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <footer>
          {rows && <button type="button" onClick={() => { setRows(null); setError('') }}>Back to the list</button>}
          <button className="primary" disabled={busy || (!!rows && !items.length)}>
            {rows ? `Add ${plural(total, 'card')}` : 'Check the list'}
          </button>
        </footer>
      </form>
    </Dialog>
  )
}

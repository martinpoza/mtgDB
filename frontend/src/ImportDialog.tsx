import { useState, type FormEvent } from 'react'
import { api, plural, type Deck, type ListedCard } from './api'
import { Dialog } from './Dialog'
import { Problems, ReviewList } from './ReviewList'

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
  const [newDeck, setNewDeck] = useState<string | null>(null)
  const [rows, setRows] = useState<ListedCard[] | null>(null)
  const [useSingles, setUseSingles] = useState(true)
  const [paid, setPaid] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const items = rows?.filter((r) => !r.problem) ?? []
  const problems = rows?.filter((r) => r.problem) ?? []
  const total = items.reduce((sum, r) => sum + r.quantity, 0)
  const haveSingles = (!!deck || newDeck !== null) && items.some((r) => r.singles)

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
          items, paid: paid === '' ? null : Number(paid), use_singles: haveSingles && useSingles,
          new_deck: newDeck ?? '', deck_id: decks.find((d) => d.name === deck)?.id ?? null,
        })
        const to = newDeck?.trim() || deck || 'your singles'
        onImported([added && `Added ${plural(added, 'new card')} to ${to}.`,
          moved && `Moved ${plural(moved, 'single')} to ${to}.`].filter(Boolean).join(' '))
      }
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog title="Import a list" onClose={onClose}>
      <form onSubmit={submit}>
        <label>Add the cards to
          <select value={newDeck === null ? deck && `deck:${deck}` : 'new'} onChange={(e) => {
            setNewDeck(e.target.value === 'new' ? '' : null)
            setDeck(e.target.value.startsWith('deck:') ? e.target.value.slice(5) : '')
          }}>
            <option value="">Singles, not in a deck</option>
            {decks.map((d) => <option key={d.id} value={`deck:${d.name}`}>{d.name}</option>)}
            <option value="new">Create a new deck…</option>
          </select>
        </label>
        {newDeck !== null && (
          <label>Name of the new deck
            <input autoFocus required maxLength={100} pattern=".*\S.*" title="Write a name" value={newDeck}
              onChange={(e) => setNewDeck(e.target.value)} />
          </label>
        )}
        {!rows ? (
          <>
            <label>One card per line, as copied from Moxfield and other apps, or a CSV
              <textarea data-autofocus required rows={10} maxLength={1_000_000} placeholder={EXAMPLE} value={text}
                onChange={(e) => setText(e.target.value)} />
            </label>
            <label>Or open a text or CSV file
              <input type="file" accept=".csv,.txt,.dec,text/csv,text/plain" onChange={(e) => openFile(e.target.files?.[0])} />
            </label>
          </>
        ) : (
          <>
            <Problems rows={problems} hint={`Go back to correct ${problems.length === 1 ? 'it' : 'them'}.`} />
            {haveSingles && (
              <label className="check">
                <input type="checkbox" checked={useSingles} onChange={(e) => setUseSingles(e.target.checked)} />
                <span>Use the singles I already have
                  <small>Moves them into the deck and adds only the copies that are missing</small></span>
              </label>
            )}
            <label>Paid for all of them, in €
              <input type="number" inputMode="decimal" min={0} max={1_000_000} step="any" placeholder="Optional" value={paid}
                onChange={(e) => setPaid(e.target.value)} />
              <small>Shared among the cards you add now, following what each is worth</small>
            </label>
            <ReviewList rows={rows} showSingles={haveSingles} onChange={setRows} />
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

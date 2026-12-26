import { useEffect, useState } from 'react'
import { api, money, plural, type Currency, type Deck, type Entry } from './api'

export type Action = 'move' | 'remove'
export type Picked = Map<number, { entry: Entry; copies: number }>

/** What to do with the cards chosen in a list. Stays at the bottom while choosing. */
export function SelectionBar({ action, picked, shown, currency, decks, deck, onPick, onCancel, onDone }: {
  action: Action
  picked: Picked
  shown: Entry[]
  currency: Currency
  decks: Deck[]
  deck?: Deck // the open one
  onPick: (picked: Picked) => void
  onCancel: () => void
  onDone: (message: string) => void
}) {
  const [target, setTarget] = useState('') // 'bench', 'singles', 'new' or 'deck:' and its name
  const [name, setName] = useState('')
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { setAsking(false); setError('') }, [picked, action])

  const chosen = [...picked.values()]
  const cards = chosen.reduce((sum, p) => sum + p.copies, 0)
  const value = chosen.reduce((sum, p) => sum + p.copies * (p.entry[currency] ?? 0), 0)
  const all = shown.every((e) => picked.has(e.id))
  const to = target === 'new' ? name.trim() : target.startsWith('deck:') ? target.slice(5) : ''

  async function bench() {
    setBusy(true)
    try {
      await api(`/decks/${deck!.id}/bench`, 'POST', { items: chosen.map((p) => ({ id: p.entry.id, quantity: p.copies })) })
      onDone(`${plural(cards, 'card')} on the bench of ${deck!.name}.`)
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

  async function send(path: 'move' | 'remove', deckName?: string) {
    setBusy(true)
    try {
      const done = await api<{ cards: number }>(`/collection/${path}`, 'POST', {
        items: chosen.map((p) => ({ id: p.entry.id, quantity: p.copies })), deck: deckName,
      })
      onDone(path === 'remove' ? `Deleted ${plural(done.cards, 'card')} from your collection.`
        : `Moved ${plural(done.cards, 'card')} to ${deckName || 'singles'}.`)
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

  return (
    <div className="selection" role="region" aria-label={action === 'move' ? 'Move cards' : 'Remove cards'}>
      <p aria-live="polite">{cards ? <><b>{plural(cards, 'card')}</b> {money(value, currency)}</>
        : `Choose the cards to ${action}`}</p>
      {asking ? (
        <>
          <span>Delete {cards === 1 ? 'it' : 'them'} from your collection?</span>
          <button className="danger" disabled={busy} onClick={() => send('remove')}>Yes, delete</button>
          <button disabled={busy} onClick={() => setAsking(false)}>Keep</button>
        </>
      ) : (
        <>
          {!all && <button onClick={() => onPick(new Map([...picked,
            ...shown.filter((e) => !picked.has(e.id)).map((e) => [e.id, { entry: e, copies: e.quantity }] as const)]))}>
            Select the {shown.length} shown</button>}
          {action === 'move' ? (
            <form className="row-actions" onSubmit={(e) => { e.preventDefault(); if (target === 'bench') bench(); else send('move', to) }}>
              <select required aria-label="Move to" value={target} onChange={(e) => setTarget(e.target.value)}>
                <option value="" disabled>Move to…</option>
                {deck && <option value="bench">The bench of this deck</option>}
                <option value="singles">Singles</option>
                {decks.filter((d) => d.id !== deck?.id).map((d) => <option key={d.id} value={`deck:${d.name}`}>{d.name}</option>)}
                <option value="new">New deck…</option>
              </select>
              {target === 'new' && <input autoFocus required maxLength={100} pattern=".*\S.*" title="Write a name"
                placeholder="Deck name" aria-label="Name of the new deck" value={name} onChange={(e) => setName(e.target.value)} />}
              <button className="primary" disabled={busy || !cards || !target}>Move</button>
            </form>
          ) : (
            <>
              {deck && <button className="primary" disabled={busy || !cards} onClick={() => send('move', '')}>Take out to singles</button>}
              <button className="danger" disabled={busy || !cards} onClick={() => setAsking(true)}>Delete from collection</button>
            </>
          )}
          <button className="quiet" disabled={busy} onClick={onCancel}>Cancel</button>
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  )
}

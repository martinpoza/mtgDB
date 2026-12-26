import { useEffect, useRef, useState } from 'react'
import { api, type Deck, type Entry } from './api'
import { CommanderChoice } from './CommanderChoice'

export const Arrow = () => (
  <svg className="arrow" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor"
    strokeWidth="1.4" aria-hidden="true"><path d="M4 12h15M13 6l6 6-6 6" /></svg>
)

/** Says where a card is. The arrow opens the places it can go to. */
export function MoveMenu({ entry, decks, onMoved }: {
  entry: Entry
  decks: Deck[]
  onMoved: (message: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [right, setRight] = useState(false) // opens towards the side with room
  const [copies, setCopies] = useState(entry.quantity)
  const [name, setName] = useState<string | null>(null) // of a new deck
  const [benching, setBenching] = useState(false) // choosing a deck it is an option for
  const [error, setError] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const valid = Number.isInteger(copies) && copies >= 1 && copies <= entry.quantity

  useEffect(() => {
    if (!open) return
    menu.current?.scrollIntoView({ block: 'nearest' })
    const outside = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false)
    addEventListener('pointerdown', outside)
    return () => removeEventListener('pointerdown', outside)
  }, [open])

  function toggle() {
    const place = box.current!.getBoundingClientRect()
    setRight(place.left + place.width / 2 > innerWidth / 2)
    setCopies(entry.quantity)
    setName(null)
    setBenching(false)
    setError('')
    setOpen(!open)
  }

  async function move(deck: string) {
    if (!valid) return setError(`Choose between 1 and ${entry.quantity} copies.`)
    try {
      await api(`/collection/${entry.id}`, 'PATCH', { deck, deck_copies: copies })
      setOpen(false)
      onMoved(`Moved ${copies} × ${entry.name} to ${deck.trim() || 'singles'}.`)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  /** From its own deck the copies leave it. For another deck it is only an idea. */
  async function bench(deck: { id: number; name: string }) {
    const leaves = deck.id === entry.deck_id
    if (leaves && !valid) return setError(`Choose between 1 and ${entry.quantity} copies.`)
    try {
      await api(`/decks/${deck.id}/bench`, 'POST', leaves ? { items: [{ id: entry.id, quantity: copies }] } : { oracle_ids: [entry.oracle_id] })
      setOpen(false)
      onMoved(`${entry.name} is on the bench of ${deck.name}.`)
    } catch (e) {
      setError((e as Error).message)
    }
  }
  const others = decks.filter((d) => d.id !== entry.deck_id)

  return (
    <div className="move" ref={box} onKeyDown={(e) => {
      if (e.key !== 'Escape' || !open) return
      setOpen(false)
      box.current?.querySelector('button')?.focus()
    }}>
      <button className={entry.deck ? 'move-button in-deck' : 'move-button'} aria-expanded={open} onClick={toggle}
        aria-label={`${entry.name}, ${entry.deck ? `in ${entry.deck}` : 'single'}. Move to another deck`}>
        <span>{entry.deck ?? (entry.benched ? `Single, option for ${entry.benched}` : 'Single')}</span><Arrow />
      </button>
      {open && (
        <div className={right ? 'move-menu right' : 'move-menu'} ref={menu}>
          <CommanderChoice entry={entry} decks={decks} onDone={(text) => { setOpen(false); onMoved(text) }} />
          {entry.quantity > 1 && (
            <label>Copies to move, of {entry.quantity}
              <input type="number" min={1} max={entry.quantity} value={copies || ''}
                onChange={(e) => setCopies(e.target.valueAsNumber || 0)} />
            </label>
          )}
          <p>{benching ? 'Keep as an option for' : 'Move to'}</p>
          {benching ? <ul>
            {others.map((d) => <li key={d.id}><button onClick={() => bench(d)}>{d.name}</button></li>)}
            <li><button className="quiet" onClick={() => setBenching(false)}>Back</button></li>
          </ul> : <ul>
            {entry.deck_id && <li><button className="lit" onClick={() => bench({ id: entry.deck_id!, name: entry.deck! })}>The bench of this deck</button></li>}
            {entry.deck && <li><button onClick={() => move('')}>Singles</button></li>}
            {others.map((d) => (
              <li key={d.id}><button onClick={() => move(d.name)}>{d.name}</button></li>
            ))}
            {name === null && <li><button className="quiet" onClick={() => setName('')}>New deck…</button></li>}
            {others.length > 0 && <li><button className="quiet" onClick={() => setBenching(true)}>{entry.deck ? 'The bench of another deck…' : 'The bench of a deck…'}</button></li>}
          </ul>}
          {name !== null && (
            <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) move(name) }}>
              <input autoFocus required maxLength={100} placeholder="Deck name" aria-label="Name of the new deck"
                value={name} onChange={(e) => setName(e.target.value)} />
              <button>Move</button>
            </form>
          )}
          {error && <p className="error" role="alert">{error}</p>}
        </div>
      )}
    </div>
  )
}

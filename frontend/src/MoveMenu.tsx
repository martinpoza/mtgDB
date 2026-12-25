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

  return (
    <div className="move" ref={box} onKeyDown={(e) => {
      if (e.key !== 'Escape' || !open) return
      setOpen(false)
      box.current?.querySelector('button')?.focus()
    }}>
      <button className={entry.deck ? 'move-button in-deck' : 'move-button'} aria-expanded={open} onClick={toggle}
        aria-label={`${entry.name}, ${entry.deck ? `in ${entry.deck}` : 'single'}. Move to another deck`}>
        <span>{entry.deck ?? 'Single'}</span><Arrow />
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
          <p>Move to</p>
          <ul>
            {entry.deck && <li><button onClick={() => move('')}>Singles</button></li>}
            {decks.filter((d) => d.id !== entry.deck_id).map((d) => (
              <li key={d.id}><button onClick={() => move(d.name)}>{d.name}</button></li>
            ))}
            {name === null && <li><button className="quiet" onClick={() => setName('')}>New deck…</button></li>}
          </ul>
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

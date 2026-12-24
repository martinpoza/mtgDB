import { useState, type FormEvent } from 'react'
import { api, money, type Currency, type Deck } from './api'

/** One button per deck. The chosen one can be renamed or deleted. */
export function Decks({ decks, loose, currency, value, onChange, onChanged }: {
  decks: Deck[]
  loose: number // cards that are in no deck
  currency: Currency
  value: string // deck id, '0' for no deck, '' for every card
  onChange: (deck: string) => void
  onChanged: () => void
}) {
  const [mode, setMode] = useState<'rename' | 'delete' | null>(null)
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const chosen = decks.find((d) => String(d.id) === value)

  function choose(deck: string) {
    setMode(null)
    setError('')
    onChange(deck === value ? '' : deck)
  }

  async function send(method: string, body?: unknown) {
    try {
      await api(`/decks/${chosen!.id}`, method, body)
      setMode(null)
      setError('')
      if (method === 'DELETE') onChange('')
      onChanged()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  return (
    <section className="decks" aria-label="Decks">
      <h2>Decks</h2>
      <ul>
        {decks.map((d) => (
          <li key={d.id}><button aria-pressed={value === String(d.id)} onClick={() => choose(String(d.id))}>
            <strong>{d.name}</strong>
            <small>{d.cards.toLocaleString()} {d.cards === 1 ? 'card' : 'cards'}, {money(d[currency], currency)}</small>
          </button></li>
        ))}
        <li><button aria-pressed={value === '0'} onClick={() => choose('0')}>
          <strong>Not in a deck</strong>
          <small>{loose.toLocaleString()} {loose === 1 ? 'card' : 'cards'}</small>
        </button></li>
      </ul>
      {chosen && (
        <div className="deck-actions">
          {mode === 'rename' ? (
            <form onSubmit={(e: FormEvent) => { e.preventDefault(); send('PATCH', { name }) }}>
              <input autoFocus required maxLength={100} aria-label="Deck name" value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => e.key === 'Escape' && setMode(null)} />
              <button className="primary">Save name</button>
              <button type="button" className="quiet" onClick={() => setMode(null)}>Cancel</button>
            </form>
          ) : mode === 'delete' ? (
            <>
              <span>Delete {chosen.name}? Its cards stay in your collection.</span>
              <button className="danger" onClick={() => send('DELETE')}>Yes, delete the deck</button>
              <button onClick={() => setMode(null)}>Keep</button>
            </>
          ) : (
            <>
              <button className="quiet" onClick={() => { setName(chosen.name); setMode('rename') }}>Rename {chosen.name}</button>
              <button className="quiet" onClick={() => setMode('delete')}>Delete deck</button>
            </>
          )}
          {error && <p className="error" role="alert">{error}</p>}
        </div>
      )}
    </section>
  )
}

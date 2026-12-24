import { useState, type FormEvent } from 'react'
import { api, type Currency, type Deck, type Entry } from './api'
import { CardForm, type Draft } from './CardForm'
import { Dialog } from './Dialog'

export function EditDialog({ entry, currency, locations, decks, onSaved, onClose }: {
  entry: Entry
  currency: Currency
  locations: string[]
  decks: Deck[]
  onSaved: () => void
  onClose: () => void
}) {
  const [draft, setDraft] = useState<Draft>({
    card_id: entry.confirmed ? entry.card_id : null,
    quantity: entry.quantity,
    finish: entry.finish,
    condition: entry.condition,
    lang: entry.lang,
    location: entry.location,
    deck: entry.deck ?? '',
    notes: entry.notes,
  })
  const [error, setError] = useState('')
  const [removing, setRemoving] = useState(false)
  const [saving, setSaving] = useState(false)

  async function send(method: string, body?: unknown) {
    setSaving(true)
    setError('')
    try {
      await api(`/collection/${entry.id}`, method, body)
      onSaved()
    } catch (e) {
      setError((e as Error).message)
      setSaving(false)
    }
  }

  function save(event: FormEvent) {
    event.preventDefault()
    const { card_id, ...rest } = draft
    send('PATCH', card_id ? { ...rest, card_id, confirmed: true } : { ...rest, confirmed: false })
  }

  return (
    <Dialog title={entry.name} onClose={onClose}>
      <form onSubmit={save}>
        <p className="card-links">
          {entry.name_es && `${entry.name_es}. `}{entry.type_line}{' '}
          <a href={entry.scryfall_uri} target="_blank" rel="noreferrer">View on Scryfall</a>
        </p>
        <CardForm oracleId={entry.oracle_id} draft={draft} onChange={setDraft}
          currency={currency} locations={locations} decks={decks} entry={entry} image={entry.image} />
        {error && <p className="error" role="alert">{error}</p>}
        <footer>
          {removing ? (
            <>
              <span>Remove {entry.quantity === 1 ? 'this card' : `all ${entry.quantity} copies`}?</span>
              <button type="button" className="danger" disabled={saving} onClick={() => send('DELETE')}>
                Yes, remove
              </button>
              <button type="button" onClick={() => setRemoving(false)}>Keep</button>
            </>
          ) : (
            <>
              <button type="button" className="danger" onClick={() => setRemoving(true)}>Remove</button>
              <button className="primary" disabled={saving}>Save changes</button>
            </>
          )}
        </footer>
      </form>
    </Dialog>
  )
}

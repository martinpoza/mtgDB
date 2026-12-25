import { useState, type FormEvent } from 'react'
import { api, type Currency, type Deck, type Entry, type NameMatch } from './api'
import { CardForm, type Draft } from './CardForm'
import { Dialog } from './Dialog'
import { NameSearch } from './NameSearch'

const EMPTY: Draft = {
  card_id: null, quantity: 1, finish: 'nonfoil', condition: 'NM', lang: 'en', location: '', deck: '', notes: '', paid: '',
}

export function AddDialog({ currency, locations, decks, initial, onAdded, onScan, onPhone, onPaste, onClose }: {
  currency: Currency
  locations: string[]
  decks: Deck[]
  initial?: { card?: NameMatch; draft: Partial<Draft> }
  onAdded: (copies: number) => void
  onScan?: (deck: string) => void
  onPhone?: (deck: string) => void
  onPaste?: (deck: string) => void
  onClose: () => void
}) {
  const [round, setRound] = useState(0) // a new one empties the search
  const [card, setCard] = useState<NameMatch | null>(initial?.card ?? null)
  const [draft, setDraft] = useState<Draft>({ ...EMPTY, ...initial?.draft })
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  function pick(match: NameMatch) {
    setCard(match)
    setMessage('')
    // Typing a Spanish name almost always means the card is Spanish.
    setDraft((d) => ({ ...d, lang: match.lang }))
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!card || saving) return
    setSaving(true)
    setError('')
    try {
      const { card_id, finish, paid, ...form } = draft
      const rest = { ...form, paid_each: paid === '' ? null : Number(paid) }
      const added = await api<Entry>('/collection', 'POST',
        // Regular is just the default here: leave it out so foil-only cards still work.
        card_id ? { ...rest, card_id, finish }
          : { ...rest, oracle_id: card.oracle_id, finish: finish === 'nonfoil' ? null : finish })
      setMessage(`Added ${draft.quantity} × ${added.name}${added.deck ? ` to ${added.deck}` : ''}. `
        + `You now have ${added.quantity} of these${added.deck ? ' there' : ''}.`)
      // These stay, since cards are usually added box by box or deck by deck.
      setDraft({ ...EMPTY, condition: draft.condition, location: draft.location, deck: added.deck ?? '' })
      setCard(null)
      setRound(round + 1)
      onAdded(draft.quantity)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog title="Add cards" onClose={onClose}>
      <form onSubmit={save}>
        {onScan && !card && (
          <div className="scan-offer">
            {onPhone && <button type="button" className="primary" onClick={() => onPhone(draft.deck)}>Scan with my phone</button>}
            <button type="button" className="primary" onClick={() => onScan(draft.deck)}>{onPhone ? 'Use this PC’s camera' : 'Scan with the camera'}</button>
            {onPaste && <button type="button" className="primary" onClick={() => onPaste(draft.deck)}>Paste a list</button>}
            <span>or write the name</span>
          </div>
        )}
        <NameSearch key={round} label="Card name, in English or Spanish" autoFocus={round > 0}
          initial={round ? '' : initial?.card?.name} onType={() => setCard(null)} onPick={pick}>
          {message && <p className="success" role="status">{message}</p>}
          {error && <p className="error" role="alert">{error}</p>}
        </NameSearch>
        {card && (
          <>
            <CardForm oracleId={card.oracle_id} draft={draft} onChange={setDraft}
              currency={currency} locations={locations} decks={decks} image={card.image} />
            <footer><button className="primary" disabled={saving}>Add to collection</button></footer>
          </>
        )}
      </form>
    </Dialog>
  )
}

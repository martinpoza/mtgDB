import { useEffect, useRef, useState, type FormEvent } from 'react'
import { api, type Currency, type Deck, type Entry, type NameMatch } from './api'
import { CardForm, type Draft } from './CardForm'
import { Dialog } from './Dialog'

const EMPTY: Draft = {
  card_id: null, quantity: 1, finish: 'nonfoil', condition: 'NM', lang: 'en', location: '', deck: '', notes: '',
}

export function AddDialog({ currency, locations, decks, initial, onAdded, onClose }: {
  currency: Currency
  locations: string[]
  decks: Deck[]
  initial?: { card?: NameMatch; draft: Partial<Draft> }
  onAdded: () => void
  onClose: () => void
}) {
  const [query, setQuery] = useState(initial?.card?.name ?? '')
  const [matches, setMatches] = useState<NameMatch[] | null>(null)
  const [active, setActive] = useState(0)
  const [card, setCard] = useState<NameMatch | null>(initial?.card ?? null)
  const [draft, setDraft] = useState<Draft>({ ...EMPTY, ...initial?.draft })
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const search = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (card || !query.trim()) return setMatches(null)
    let current = true
    const timer = setTimeout(() => {
      api<NameMatch[]>(`/cards/names?q=${encodeURIComponent(query)}`)
        .then((found) => {
          if (!current) return
          setMatches(found)
          setActive(0)
          setError('')
        })
        .catch((e) => current && setError(e.message))
    }, 120)
    return () => { current = false; clearTimeout(timer) }
  }, [query, card])

  function pick(match: NameMatch) {
    setCard(match)
    setQuery(match.matched)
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
      const { card_id, finish, ...rest } = draft
      const added = await api<Entry>('/collection', 'POST',
        // Regular is just the default here: leave it out so foil-only cards still work.
        card_id ? { ...rest, card_id, finish }
          : { ...rest, oracle_id: card.oracle_id, finish: finish === 'nonfoil' ? null : finish })
      setMessage(`Added ${draft.quantity} × ${added.name}${added.deck ? ` to ${added.deck}` : ''}. `
        + `You now have ${added.quantity} of these${added.deck ? ' there' : ''}.`)
      // These stay, since cards are usually added box by box or deck by deck.
      setDraft({ ...EMPTY, condition: draft.condition, location: draft.location, deck: added.deck ?? '' })
      setCard(null)
      setQuery('')
      search.current?.focus()
      onAdded()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog title="Add cards" onClose={onClose}>
      <form onSubmit={save}>
        <label className="name-search">Card name, in English or Spanish
          <input ref={search} data-autofocus autoComplete="off" value={query}
            role="combobox" aria-expanded={!!matches?.length} aria-controls="matches"
            aria-activedescendant={matches?.length ? `match-${active}` : undefined}
            onChange={(e) => { setQuery(e.target.value); setCard(null) }}
            onKeyDown={(e) => {
              if (card) return // Enter now submits the form.
              if (e.key === 'Enter') {
                e.preventDefault()
                if (matches?.[active]) pick(matches[active])
              } else if (matches?.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
                e.preventDefault()
                const step = e.key === 'ArrowDown' ? 1 : -1
                setActive((active + step + matches.length) % matches.length)
              }
            }} />
        </label>
        {message && <p className="success" role="status">{message}</p>}
        {error && <p className="error" role="alert">{error}</p>}
        {matches && !card && (
          matches.length === 0 ? <p>No card has that name. Check the spelling or type less of it.</p> : (
            <ul id="matches" role="listbox" className="matches">
              {matches.map((m, i) => (
                <li key={m.oracle_id} id={`match-${i}`} role="option" aria-selected={i === active}
                  onMouseEnter={() => setActive(i)} onClick={() => pick(m)}>
                  {m.image && <img src={m.image} alt="" />}
                  <span>{m.matched}
                    <small>{m.matched !== m.name && `${m.name}, `}{m.type_line}</small>
                  </span>
                </li>
              ))}
            </ul>
          )
        )}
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

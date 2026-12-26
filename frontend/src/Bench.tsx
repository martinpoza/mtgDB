import { useState } from 'react'
import { api, money, plural, type BenchCard, type Currency, type Deck, type NameMatch } from './api'
import { NameSearch } from './NameSearch'
import { useLoad } from './useLoad'

/** Cards that might go in a deck. Putting one in is a single press. */
export function Bench({ deck, version, currency, onChanged, onHave }: {
  deck: Deck
  version: number
  currency: Currency
  onChanged: (message?: string) => void
  onHave: (card: NameMatch) => void // it was just bought
}) {
  const path = `/decks/${deck.id}/bench`
  const { data: cards, error, send } = useLoad<BenchCard[]>(path, version)
  const [adding, setAdding] = useState(false)
  const [wished, setWished] = useState<number[]>([])
  const [failed, setFailed] = useState('')

  async function play(card: BenchCard, from: number | null) {
    if (await send(`${path}/${card.id}/play`, 'POST', { from_deck: from })) onChanged(`${card.name} is in ${deck.name}.`)
  }

  async function wish(card: BenchCard) {
    try {
      await api('/wishlist', 'POST', { items: [{ oracle_id: card.oracle_id, quantity: card.quantity }] })
      setWished([...wished, card.id])
      setFailed('')
      onChanged(`${card.name} is in your wishlist.`)
    } catch (e) {
      setFailed((e as Error).message)
    }
  }

  return (
    <section className="bench" aria-label={`Bench of ${deck.name}`}>
      <header>
        <h3>Bench</h3>
        {!!cards?.length && <span className="soft">{plural(cards.length, 'option')}</span>}
        <button aria-expanded={adding} onClick={() => setAdding(!adding)}>{adding ? 'Done' : 'Add an option'}</button>
      </header>
      {cards?.length === 0 && !adding && (
        <p className="hint">Cards you are considering for this deck. Send one here with the arrow under it, or add any card, even one you don't own.</p>
      )}
      {adding && (
        <div className="bench-search">
          {/* A new key empties the field after each card. */}
          <NameSearch key={cards?.length} autoFocus label="Any Magic card" onPick={(m) => send(path, 'POST', { oracle_ids: [m.oracle_id] })} />
        </div>
      )}
      {(error || failed) && <p className="error" role="alert">{error || failed}</p>}
      {!!cards?.length && (
        <ul className="bench-cards">
          {cards.map((c) => (
            <li key={c.id}>
              {c.image ? <img src={c.image} alt="" loading="lazy" /> : <span className="no-image" />}
              <strong>{c.name}{c.quantity > 1 && ` ×${c.quantity}`}</strong>
              <small>{c.singles ? plural(c.singles, 'single') : c.in_decks.length ? `In ${c.in_decks.map((d) => d.name).join(', ')}`
                : `You don't own it, ${money(c[currency], currency)}`}{c.here > 0 && `. ${c.here} in this deck too`}</small>
              {c.singles > 0 ? <button className="lit" onClick={() => play(c, null)}>Put in the deck</button>
                : c.in_decks.length ? c.in_decks.map((d) => <button key={d.id} className="lit" onClick={() => play(c, d.id)}>Take it from {d.name}</button>)
                  : <>
                    <button className="lit" onClick={() => onHave({ oracle_id: c.oracle_id, name: c.name, matched: c.name, lang: 'en', type_line: c.type_line, image: c.image })}>I have it now</button>
                    <button disabled={wished.includes(c.id)} onClick={() => wish(c)}>{wished.includes(c.id) ? 'In your wishlist' : 'Add to wishlist'}</button>
                  </>}
              <button className="quiet" aria-label={`Take ${c.name} off the bench`} onClick={() => send(`${path}/${c.id}`, 'DELETE').then(() => onChanged())}>Remove</button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

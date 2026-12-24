import { useState, type FormEvent } from 'react'
import { api, FINISHES, money, small, type Finish, type NameMatch, type Wish } from './api'
import type { Draft } from './CardForm'
import type { PanelProps } from './Extras'
import { NameSearch } from './NameSearch'
import { useLoad } from './useLoad'

export function WishlistPanel({ currency, version, onChanged, onGot }: PanelProps & {
  onGot: (card: NameMatch, draft: Partial<Draft>, wish: Wish) => void
}) {
  const { data, error, send } = useLoad<Wish[]>('/wishlist', version)
  const [card, setCard] = useState<NameMatch | null>(null)
  const [round, setRound] = useState(0) // a new one empties the search
  const [quantity, setQuantity] = useState(1)
  const [target, setTarget] = useState('')

  async function add(event: FormEvent) {
    event.preventDefault()
    if (!card) return
    const body = { items: [{ oracle_id: card.oracle_id, quantity, target: target === '' ? null : Number(target) }] }
    if (!await send('/wishlist', 'POST', body)) return
    setCard(null)
    setRound(round + 1)
    setQuantity(1)
    setTarget('')
  }

  async function changeTarget(wish: Wish, value: string) {
    if (value === String(wish.target ?? '')) return
    if (await send(`/wishlist/${wish.id}`, 'PATCH', { target: value === '' ? '' : Number(value) })) onChanged('Price saved.')
  }

  const total = data?.reduce((sum, w) => sum + w.quantity * (w[currency] ?? 0), 0) ?? 0
  return (
    <>
      <form className="narrow" onSubmit={add}>
        <NameSearch key={round} label="Card you want" autoFocus={round > 0} onType={() => setCard(null)} onPick={setCard} />
        {card && (
          <div className="fields">
            <label className="wide">Copies
              <input type="number" min={1} max={9999} required value={quantity || ''}
                onChange={(e) => setQuantity(e.target.valueAsNumber || 0)} />
            </label>
            <label className="wide">Tell me when it costs, in €
              <input type="number" inputMode="decimal" min={0} max={1_000_000} step="any" placeholder="Optional"
                value={target} onChange={(e) => setTarget(e.target.value)} />
            </label>
          </div>
        )}
        {card && <button className="primary">Add to wishlist</button>}
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {data?.length === 0 && <p className="hint">Your wishlist is empty. Look for a card, or add the missing ones of a deck or a set.</p>}
      {!!data?.length && (
        <>
          <p className="figure"><b>{money(total, currency)}</b> For everything, at the lowest price of each</p>
          <ul className="rows wishes">
            {data.map((w) => (
              <li key={w.id}>
                {w.image && <img src={small(w.image)} alt="" loading="lazy" />}
                <span className="row-name">{w.quantity > 1 && `${w.quantity} × `}{w.name}
                  <small>{[w.card_id ? `${w.set_code.toUpperCase()} ${w.collector_number}` : 'Any edition',
                    w.finish !== 'nonfoil' && FINISHES[w.finish], w.owned > 0 && `you have ${w.owned}`].filter(Boolean).join(', ')}</small></span>
                <span className={w.reached ? 'price lit' : 'price'}>{money(w[currency], currency)}
                  {w.reached && <small>At your price</small>}</span>
                <label>Wanted at, €
                  <input key={w.target} type="number" inputMode="decimal" min={0} max={1_000_000} step="any" placeholder="Any"
                    aria-label={`Price you want for ${w.name}, in euros`} defaultValue={w.target ?? ''}
                    onBlur={(e) => e.target.validity.valid && changeTarget(w, e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
                </label>
                <span className="row-actions">
                  <button onClick={() => onGot(
                    { oracle_id: w.oracle_id, name: w.name, matched: w.name, lang: 'en', type_line: w.type_line, image: w.image },
                    { card_id: w.card_id, quantity: w.quantity, finish: w.finish as Finish }, w)}>I have it</button>
                  <button className="quiet" aria-label={`Remove ${w.name} from the wishlist`}
                    onClick={async () => { if (await send(`/wishlist/${w.id}`, 'DELETE')) onChanged(`${w.name} is off your wishlist.`) }}>Remove</button>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  )
}

/** Takes off the wishlist what has just been added to the collection. */
export async function fulfil(wish: Wish, copies: number) {
  if (copies >= wish.quantity) await api(`/wishlist/${wish.id}`, 'DELETE')
  else await api(`/wishlist/${wish.id}`, 'PATCH', { quantity: wish.quantity - copies })
}

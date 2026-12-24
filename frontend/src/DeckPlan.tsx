import { useState, type FormEvent } from 'react'
import { api, money, plural, small, type PlannedCard } from './api'
import type { PanelProps } from './Extras'

interface Plan { cards: PlannedCard[]; problems: { line: string; problem: string }[] }

/** Compares a deck list with the collection. */
export function DeckPlan({ currency, onChanged }: PanelProps) {
  const [text, setText] = useState('')
  const [plan, setPlan] = useState<Plan | null>(null)
  const [borrow, setBorrow] = useState(false)
  const [error, setError] = useState('')

  async function check(event: FormEvent) {
    event.preventDefault()
    try {
      const found = await api<Plan>('/plan', 'POST', { text })
      if (!found.cards.length && !found.problems.length) throw new Error('There are no cards in this list.')
      setPlan(found)
      setError('')
    } catch (e) {
      setError((e as Error).message)
    }
  }

  if (!plan) {
    return (
      <form className="narrow" onSubmit={check}>
        <label>The deck you want, one card per line
          <textarea required rows={9} maxLength={1_000_000} placeholder={'1 Sol Ring\n1 Arcane Signet\n4 Llanowar Elves'}
            value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary">See what is missing</button>
      </form>
    )
  }

  const cards = plan.cards.map((c) => {
    const inDecks = c.in_decks.reduce((sum, d) => sum + d.copies, 0)
    return { ...c, inDecks, missing: Math.max(c.needed - c.singles - (borrow ? inDecks : 0), 0) }
  })
  const missing = cards.filter((c) => c.missing)
  const copies = missing.reduce((sum, c) => sum + c.missing, 0)
  const needed = cards.reduce((sum, c) => sum + c.needed, 0)
  const cost = missing.reduce((sum, c) => sum + c.missing * (c[currency] ?? 0), 0)
  const unpriced = missing.filter((c) => c[currency] === null).length

  async function wish() {
    try {
      await api('/wishlist', 'POST', { items: missing.map((c) => ({ oracle_id: c.oracle_id, quantity: c.missing })) })
      onChanged(`${plural(missing.length, 'card')} added to your wishlist.`)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  return (
    <>
      <p className="figure"><b>{copies ? money(cost, currency) : 'You have it all'}</b>
        {copies ? `For the ${plural(copies, 'card')} missing of ${needed}, in their cheapest edition` : `Every one of the ${needed} cards`}
        {unpriced > 0 && `. ${plural(unpriced, 'card')} without a price ${unpriced === 1 ? 'is' : 'are'} not counted`}</p>
      {cards.some((c) => c.inDecks) && (
        <label className="check">
          <input type="checkbox" checked={borrow} onChange={(e) => setBorrow(e.target.checked)} />
          <span>Count the copies in my other decks
            <small>You would have to take them out of those decks</small></span>
        </label>
      )}
      <div className="deck-actions">
        {!!missing.length && <button className="primary" onClick={wish}>Add missing to wishlist</button>}
        <button className={missing.length ? '' : 'flush'} onClick={() => setPlan(null)}>Change the list</button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {!!plan.problems.length && (
        <div className="problems"><p className="error">{plural(plan.problems.length, 'line')} not understood</p>
          <ul>{plan.problems.map((p, i) => <li key={i}>{p.line}<small>{p.problem}</small></li>)}</ul></div>
      )}
      <ul className="rows">
        {[...missing, ...cards.filter((c) => !c.missing)].map((c) => (
          <li key={c.oracle_id} className={c.missing ? '' : 'have'}>
            {c.image && <img src={small(c.image)} alt="" loading="lazy" />}
            <span className="row-name">{c.name}
              <small>{[c.singles > 0 && plural(c.singles, 'single'),
                ...c.in_decks.map((d) => `${d.copies} in ${d.name}`)].filter(Boolean).join(', ') || 'You have none'}</small></span>
            <span className="price">{c.missing ? `${c.missing} missing` : 'You have it'}
              {!!c.missing && <small>{c[currency] === null ? 'No price' : `${money(c[currency], currency)} each`}</small>}</span>
          </li>
        ))}
      </ul>
    </>
  )
}

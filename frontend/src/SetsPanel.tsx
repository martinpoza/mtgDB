import { useState } from 'react'
import { api, money, plural, small, type Currency, type Finish, type MissingCard, type SetProgress } from './api'
import type { PanelProps } from './Extras'
import { Arrow } from './MoveMenu'
import { useLoad } from './useLoad'

function Missing({ set, every, currency, onChanged }: Omit<PanelProps, 'version'> & {
  set: SetProgress
  every: boolean
  currency: Currency
}) {
  const { data, error } = useLoad<MissingCard[]>(`/sets/${set.code}/missing?every_version=${every}`)
  const [shown, setShown] = useState(30)
  const [problem, setProblem] = useState('')

  async function wish(cards: MissingCard[]) {
    try {
      await api('/wishlist', 'POST', { items: cards.map((c) => ({
        oracle_id: c.oracle_id, card_id: c.card_id,
        finish: (c.finishes.includes('nonfoil') ? 'nonfoil' : c.finishes.split(',')[0]) as Finish })) })
      onChanged(cards.length === 1 ? `${cards[0].name} is on your wishlist.` : `${plural(cards.length, 'card')} added to your wishlist.`)
    } catch (e) {
      setProblem((e as Error).message)
    }
  }

  if (!data) return error ? <p className="error" role="alert">{error}</p> : <p role="status">Looking for the missing cards…</p>
  if (!data.length) return <p className="hint">You have them all.</p>
  return (
    <>
      <div className="deck-actions"><button className="flush" onClick={() => wish(data)}>Add all {data.length} to the wishlist</button></div>
      {problem && <p className="error" role="alert">{problem}</p>}
      <ul className="rows">
        {data.slice(0, shown).map((c) => (
          <li key={c.card_id}>
            {c.image && <img src={small(c.image)} alt="" loading="lazy" />}
            <span className="row-name">{c.name}<small>Number {c.collector_number}</small></span>
            <span className="price">{money(c[currency], currency)}</span>
            <button aria-label={`Add ${c.name} to the wishlist`} onClick={() => wish([c])}>Want</button>
          </li>
        ))}
      </ul>
      {data.length > shown && <button className="more" onClick={() => setShown(shown + 60)}>Show more ({data.length - shown} left)</button>}
    </>
  )
}

export function SetsPanel({ currency, version, onChanged, unconfirmed }: PanelProps & { unconfirmed: number }) {
  const [every, setEvery] = useState(false)
  const [opened, setOpened] = useState('')
  const { data, error } = useLoad<SetProgress[]>(`/sets?every_version=${every}`, version)

  return (
    <>
      <div className="switch wide-switch" role="group" aria-label="What to count">
        <button aria-pressed={!every} onClick={() => setEvery(false)}>Different cards</button>
        <button aria-pressed={every} onClick={() => setEvery(true)}>Every version</button>
      </div>
      <p className="hint">{every ? 'Counts each number of the set, with special art and borders.' : 'Counts each card once, whatever its art.'}
        {unconfirmed > 0 && ` ${plural(unconfirmed, 'card')} with an edition to check ${unconfirmed === 1 ? 'is' : 'are'} not counted.`}</p>
      {error && <p className="error" role="alert">{error}</p>}
      {!data && !error && <p role="status">Counting your sets…</p>}
      {data?.length === 0 && <p className="hint">Choose the edition of your cards to see your sets here.</p>}
      <ul className="sets">
        {data?.map((s) => {
          const rest = s.total - s.owned
          const unpriced = s[`unpriced_${currency}`]
          return (
            <li key={s.code}>
              <button aria-expanded={opened === s.code} onClick={() => setOpened(opened === s.code ? '' : s.code)}>
                <span className="row-name">{s.name}<small>{s.released_at.slice(0, 4)}</small></span>
                <span className="done">{s.owned} of {s.total}<i><b style={{ width: `${(s.owned / s.total) * 100}%` }} /></i></span>
                <span className="price">{rest ? money(s[currency], currency) : 'Complete'}
                  {rest > 0 && <small>{unpriced ? `to finish, without ${unpriced} with no price` : 'to finish'}</small>}</span>
                <Arrow />
              </button>
              {opened === s.code && <Missing key={String(every)} set={s} every={every} currency={currency} onChanged={onChanged} />}
            </li>
          )
        })}
      </ul>
    </>
  )
}

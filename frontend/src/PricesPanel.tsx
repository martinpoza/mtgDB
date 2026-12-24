import { useState } from 'react'
import { date, FINISHES, money, plural, small, type Currency, type DayValue, type Mover, type Movers } from './api'
import type { PanelProps } from './Extras'
import { LineChart } from './LineChart'
import { useLoad } from './useLoad'

const PERIODS = [[7, 'Week'], [30, 'Month'], [90, '3 months'], [365, 'Year']] as const

const signed = (value: number, currency: Currency) =>
  `${value > 0 ? '+' : value < 0 ? '−' : ''}${money(Math.abs(value), currency)}`

function List({ title, cards, currency, onFind }: {
  title: string
  cards: Mover[]
  currency: Currency
  onFind: (name: string) => void
}) {
  if (!cards.length) return null
  return (
    <div>
      <h3>{title}</h3>
      <ul className="rows">
        {cards.map((c) => (
          <li key={`${c.card_id}${c.finish}`}>
            {c.image && <img src={small(c.image)} alt="" loading="lazy" />}
            <button className="row-name" onClick={() => onFind(c.name)}>{c.name}
              <small>{[`${c.set_code.toUpperCase()} ${c.collector_number}`, c.finish !== 'nonfoil' && FINISHES[c.finish],
                c.quantity > 1 && plural(c.quantity, 'copy').replace('copys', 'copies')].filter(Boolean).join(', ')}</small>
            </button>
            <span className="price">{signed(c.change * c.quantity, currency)}
              <small>{money(c.before, currency)} to {money(c.price, currency)}{c.quantity > 1 && ' each'}</small></span>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function PricesPanel({ currency, version, onFind }: PanelProps & { onFind: (name: string) => void }) {
  const [days, setDays] = useState(30)
  const { data, error } = useLoad<Movers>(`/prices/movers?days=${days}`, version)
  const { data: values } = useLoad<DayValue[]>('/collection/history', version)
  if (!data) return error ? <p className="error" role="alert">{error}</p> : <p role="status">Loading prices…</p>

  const { change, rises, falls } = data[currency]
  const { copies, paid, worth } = data.paid
  return (
    <>
      {values && values.length > 1 && (
        <>
          <h3>Value of your collection</h3>
          <LineChart currency={currency} label="Value of your collection"
            points={values.map((v) => ({ day: v.day, value: v[currency] }))} />
          <p className="hint">It also changes when you add or remove cards.</p>
        </>
      )}
      <div className="switch wide-switch" role="group" aria-label="Period">
        {PERIODS.map(([d, name]) => (
          <button key={d} aria-pressed={days === d} onClick={() => setDays(d)}>{name}</button>
        ))}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {rises.length || falls.length ? (
        <>
          <p className="figure"><b>{signed(change, currency)}</b> The cards you own today, in this time</p>
          <div className="columns">
            <List title="Biggest rises" cards={rises} currency={currency} onFind={onFind} />
            <List title="Biggest drops" cards={falls} currency={currency} onFind={onFind} />
          </div>
        </>
      ) : (
        <p className="hint">{data.tracked_since
          ? `No price has changed in this time. mtgDB has followed your cards since ${date(data.tracked_since)}, and checks prices every day it is open.`
          : 'mtgDB starts to follow your cards with the next price update.'}</p>
      )}
      <h3>What you paid</h3>
      {copies ? (
        <p className="figure"><b>{signed(worth - paid, 'eur')}</b>
          You paid {money(paid, 'eur')} for {plural(copies, 'card')} that {copies === 1 ? 'is' : 'are'} worth {money(worth, 'eur')} today</p>
      ) : (
        <p className="hint">Write what you paid when you add or edit a card, a list or a precon, and the difference appears here.</p>
      )}
    </>
  )
}

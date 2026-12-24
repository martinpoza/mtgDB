import { useEffect, useState } from 'react'
import { api, date, FINISHES, type Currency, type DayPrice, type Entry } from './api'
import { LineChart } from './LineChart'

/** How the price of a card has changed since mtgDB follows it. */
export function PriceHistory({ entry, currency }: { entry: Entry; currency: Currency }) {
  const [days, setDays] = useState<DayPrice[] | null>(null)
  useEffect(() => {
    let current = true
    api<DayPrice[]>(`/prices/${entry.card_id}`).then((d) => current && setDays(d)).catch(() => {})
    return () => { current = false }
  }, [entry.card_id])
  if (!days) return null

  const column = entry.finish === 'nonfoil' ? currency : `${currency}_${entry.finish}` as const
  const points = days.filter((d) => d[column] !== null).map((d) => ({ day: d.day, value: d[column]! }))
  if (!points.length) return null
  return (
    <section className="price-history">
      <h3>Price{entry.finish !== 'nonfoil' && `, ${FINISHES[entry.finish].toLowerCase()}`}</h3>
      {points.length > 1 ? <LineChart points={points} currency={currency} label={`Price of ${entry.name}`} />
        : <p className="hint">Followed since {date(points[0].day)}. The chart appears when the price changes.</p>}
    </section>
  )
}

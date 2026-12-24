import { useEffect, useState } from 'react'
import { artOf, money, type Currency, type DayValue, type Entry, type Page, type Stats } from './api'

/** Collection value over the art of the most valuable card in view. */
export function Hero({ page, stats, history, filtered, currency, onOpen, onClear }: {
  page: Page | null
  stats: Stats | null
  history: DayValue[]
  filtered: boolean
  currency: Currency
  onOpen: (entry: Entry) => void
  onClear: () => void
}) {
  const card = page?.featured ?? null
  const art = card?.image ? artOf(card.image) : null
  const [layers, setLayers] = useState<string[]>([])

  // Load the next illustration first, then fade it in over the current one.
  useEffect(() => {
    if (!art) return setLayers([])
    let current = true
    const image = new Image()
    image.onload = () => current && setLayers((old) => [...old.filter((l) => l !== art).slice(-1), art])
    image.src = art
    return () => { current = false }
  }, [art])

  const first = history[0]
  const change = first && stats ? stats[currency] - first[currency] : 0
  const cards = (filtered ? page?.cards : stats?.cards) ?? 0

  return (
    <section className="hero">
      <div className="hero-art" aria-hidden="true">
        {layers.map((src) => <img key={src} src={src} alt="" />)}
      </div>
      <div className="hero-text">
        <h1>{filtered ? 'Matching cards' : 'Your collection'}</h1>
        <p className="value">{money((filtered ? page : stats)?.[currency] ?? 0, currency)}</p>
        <p>
          {cards.toLocaleString()} {cards === 1 ? 'card' : 'cards'}
          {!filtered && stats && `, ${stats.unique_cards.toLocaleString()} different`}
          {!filtered && history.length > 1 && Math.abs(change) >= 0.01 && (
            `, ${change > 0 ? '+' : '−'}${money(Math.abs(change), currency)} since ${
              new Date(`${first.day}T00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`
          )}
          {filtered && <button className="quiet" onClick={onClear}>Clear filters</button>}
        </p>
      </div>
      {card && (
        <button className="hero-card" onClick={() => onOpen(card)}>
          {(card.lang === 'es' && card.name_es) || card.name}
          <small>{money(card[currency], currency)}{card.artist && `. Art by ${card.artist}, © Wizards of the Coast`}</small>
        </button>
      )}
    </section>
  )
}

import { useEffect, useRef } from 'react'
import { largeOf, markLoaded, money, type Currency, type DayValue, type Entry, type Stats } from './api'

/** The value of the whole collection next to its most valuable card. */
export function Hero({ card, stats, history, currency, onOpen }: {
  card: Entry | null
  stats: Stats | null
  history: DayValue[]
  currency: Currency
  onOpen: (entry: Entry) => void
}) {
  const section = useRef<HTMLElement>(null)

  // The card leans towards the mouse, wherever it is on the page.
  useEffect(() => {
    const still = matchMedia('(prefers-reduced-motion: reduce)')
    const move = (event: PointerEvent) => {
      if (still.matches || event.pointerType === 'touch') return
      section.current?.style.setProperty('--lean-x', String((event.clientX / innerWidth) * 2 - 1))
      section.current?.style.setProperty('--lean-y', String((event.clientY / innerHeight) * 2 - 1))
    }
    addEventListener('pointermove', move, { passive: true })
    return () => removeEventListener('pointermove', move)
  }, [])

  const first = history[0]
  const change = first && stats ? stats[currency] - first[currency] : 0
  const cards = stats?.cards ?? 0

  return (
    <section className="hero" ref={section}>
      <div className="hero-text">
        <h1>Your collection</h1>
        <p className="value">{money(stats?.[currency] ?? 0, currency)}</p>
        <p>
          {cards.toLocaleString()} {cards === 1 ? 'card' : 'cards'}
          {stats && `, ${stats.unique_cards.toLocaleString()} different`}
          {history.length > 1 && Math.abs(change) >= 0.01 && (
            `, ${change > 0 ? '+' : '−'}${money(Math.abs(change), currency)} since ${
              new Date(`${first.day}T00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`
          )}
        </p>
      </div>
      {card?.image && (
        <button className="hero-card" onClick={() => onOpen(card)}>
          <span className="stage">
            <span key={card.id} className={`slab ${card.finish !== 'nonfoil' ? 'foil' : ''}`}>
              <img src={largeOf(card.image)} alt="" onLoad={markLoaded} />
            </span>
          </span>
          <span className="caption">
            <strong>{(card.lang === 'es' && card.name_es) || card.name}</strong>
            <span className="price">{money(card[currency], currency)}</span>
            <small>{stats?.unconfirmed ? 'Most valuable with a confirmed edition' : 'Your most valuable card'}</small>
          </span>
        </button>
      )}
    </section>
  )
}

import { useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { date, money, type Currency } from './api'

const W = 600
const H = 150

/** One value over time. Follow it with the pointer or the arrow keys. */
export function LineChart({ points, currency, label }: {
  points: { day: string; value: number }[]
  currency: Currency
  label: string
}) {
  const [active, setActive] = useState<number | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const fill = useId()

  const time = points.map((p) => Date.parse(p.day))
  const values = points.map((p) => p.value)
  const low = Math.min(...values)
  const high = Math.max(...values)
  const room = (high - low || high || 1) * 0.12
  const x = (i: number) => ((time[i] - time[0]) / (time.at(-1)! - time[0] || 1)) * W
  const y = (value: number) => H - ((value - low + room) / (high - low + 2 * room)) * H
  // A price stays the same until the day it changes.
  const line = points.map((p, i) => (i ? `H${x(i)}V${y(p.value)}` : `M0 ${y(p.value)}`)).join('')

  function follow(event: PointerEvent) {
    const { left, width } = box.current!.getBoundingClientRect()
    const at = ((event.clientX - left) / width) * W
    const next = points.findIndex((_, i) => x(i) > at)
    setActive(next === -1 ? points.length - 1 : Math.max(next - 1, 0))
  }

  function step(event: KeyboardEvent) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const from = active ?? points.length - 1
    setActive(Math.min(Math.max(from + (event.key === 'ArrowLeft' ? -1 : 1), 0), points.length - 1))
  }

  const shown = active !== null && active < points.length ? active : points.length - 1
  return (
    <figure className="chart">
      <figcaption aria-live="polite"><b>{money(points[shown].value, currency)}</b> {date(points[shown].day)}</figcaption>
      <div ref={box} className="plot" tabIndex={0} role="img"
        aria-label={`${label}, from ${money(values[0], currency)} on ${date(points[0].day)} to ${
          money(values.at(-1)!, currency)}. Lowest ${money(low, currency)}, highest ${money(high, currency)}.`}
        onPointerMove={follow} onPointerDown={follow} onPointerLeave={() => setActive(null)}
        onKeyDown={step} onBlur={() => setActive(null)}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
          <linearGradient id={fill} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="var(--gold)" stopOpacity="0.22" /><stop offset="1" stopColor="var(--gold)" stopOpacity="0" />
          </linearGradient>
          <path d={`${line}V${H}H0Z`} fill={`url(#${fill})`} />
          <path d={line} fill="none" stroke="var(--gold)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        </svg>
        <i style={{ left: `${(x(shown) / W) * 100}%`, top: `${(y(points[shown].value) / H) * 100}%` }} />
      </div>
      <p className="axis"><span>{date(points[0].day)}</span><span>{date(points.at(-1)!.day)}</span></p>
    </figure>
  )
}

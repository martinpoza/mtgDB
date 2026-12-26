import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { api, largeOf, money, type Currency, type DayValue, type Entry, type Stats } from './api'
import { FullView } from './FullView'
import { artOf, lightOf } from './World'

const EACH = 90_000 // for each background
const REFRESH = 30 * 60_000

const dayOf = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

/** The same card all day, on every screen. */
function cardOf(day: string, cards: Entry[]) {
  let mix = 2166136261
  for (const letter of day) mix = Math.imul(mix ^ letter.charCodeAt(0), 16777619)
  mix = Math.imul(mix ^ (mix >>> 15), 0x85ebca6b)
  const list = [...cards].sort((a, b) => a.id - b.id)
  return list[((mix ^ (mix >>> 13)) >>> 0) % list.length]
}

/** For a spare screen: the time, the card of the day and what the collection is worth. */
export function Wallpaper({ stats, history, currency, onRefresh, onClose }: {
  stats: Stats | null
  history: DayValue[]
  currency: Currency
  onRefresh: () => void
  onClose: () => void
}) {
  const screen = useRef<HTMLDivElement>(null)
  const [now, setNow] = useState(() => new Date())
  const [cards, setCards] = useState<Entry[]>([])
  const [turn, setTurn] = useState(0)
  const [quiet, setQuiet] = useState(false)
  const [full, setFull] = useState(false)
  const [value, setValue] = useState(() => localStorage.getItem('wallpaper-value') !== 'off')
  const refresh = useRef(onRefresh)
  refresh.current = onRefresh

  useEffect(() => {
    // The address opens it directly, on a tablet for example.
    setAddress('#wallpaper')
    return () => setAddress('')
  }, [])
  useEffect(() => {
    const load = () => api<Entry[]>('/collection/cards').then((found) => {
      const seen = new Set<string>()
      setCards(found.filter((c) => c.image && !seen.has(c.oracle_id) && seen.add(c.oracle_id)
        && !c.type_line.startsWith('Basic Land')))
    }).catch(() => {}) // What is on the screen stays.
    load()
    const timers = [
      setInterval(() => setNow(new Date()), 1000),
      setInterval(() => setTurn((t) => t + 1), EACH),
      setInterval(() => { load(); refresh.current() }, REFRESH),
    ]
    return () => timers.forEach(clearInterval)
  }, [])

  // Keeps the screen on. The browser drops this when the page is hidden.
  useEffect(() => {
    let lock: WakeLockSentinel | undefined
    let gone = false
    const ask = () => {
      if (!document.hidden) navigator.wakeLock?.request('screen').then((l) => { if (gone) l.release(); else lock = l }).catch(() => {})
    }
    ask()
    document.addEventListener('visibilitychange', ask)
    const changed = () => setFull(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', changed)
    return () => {
      gone = true
      document.removeEventListener('visibilitychange', ask)
      document.removeEventListener('fullscreenchange', changed)
      lock?.release().catch(() => {})
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
    }
  }, [])
  useEffect(() => {
    let timer = 0
    const moved = () => {
      setQuiet(false)
      clearTimeout(timer)
      timer = window.setTimeout(() => setQuiet(true), 4000)
    }
    moved()
    for (const kind of ['pointermove', 'pointerdown', 'keydown']) addEventListener(kind, moved)
    return () => {
      clearTimeout(timer)
      for (const kind of ['pointermove', 'pointerdown', 'keydown']) removeEventListener(kind, moved)
    }
  }, [])

  const today = dayOf(now)
  const card = cards.length ? cardOf(today, cards) : undefined
  // The card of the day first, and then the most valuable ones.
  const behind = !card ? undefined : turn % 13 === 0 ? card : cards[(turn % 13 - 1) % cards.length]
  const before = [...history].reverse().find((d) => d.day < today)
  const change = stats && before && before[currency] !== null ? stats[currency] - before[currency]! : null
  const minute = now.getHours() * 60 + now.getMinutes()
  return (
    <FullView id="wallpaper" label="Wallpaper" onClose={onClose}>
      <div className="wall" ref={screen} data-quiet={quiet || undefined}
        // Moves a little every minute, so that nothing is burnt into the screen.
        style={{ '--light': lightOf(behind?.colors ?? ''), '--shift-x': `${Math.sin(minute * 0.7) * 10}px`, '--shift-y': `${Math.cos(minute * 0.9) * 10}px` } as CSSProperties}>
        {behind?.image && <img className="wall-art" key={`${turn}-${behind.id}`} src={artOf(behind.image)} alt="" />}
        <div className="wall-body">
          <div className="wall-time">
            <time dateTime={now.toISOString()}>{now.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</time>
            <p>{now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}</p>
            {value && stats && (
              <p className="wall-value">{money(stats[currency], currency)}
                {!!change && Math.abs(change) >= 0.005 && <small>{change > 0 ? '+' : '−'}{money(Math.abs(change), currency)} since {
                  new Date(`${before!.day}T12:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}</small>}
              </p>
            )}
          </div>
          {card?.image && (
            <figure>
              <img src={largeOf(card.image)} alt={card.name} />
              <figcaption><span className="lit">Card of the day</span>{card.deck && ` from ${card.deck}`}</figcaption>
            </figure>
          )}
        </div>
        {behind?.artist && <p className="wall-credit">{(behind.lang === 'es' && behind.name_es) || behind.name}, art by {behind.artist}</p>}
        <nav className="view-bar">
          <button onClick={() => { localStorage.setItem('wallpaper-value', value ? 'off' : 'on'); setValue(!value) }}>{value ? 'Hide the value' : 'Show the value'}</button>
          {document.fullscreenEnabled && <button onClick={() => (full ? document.exitFullscreen() : screen.current!.requestFullscreen()).catch(() => {})}>
            {full ? 'Leave full screen' : 'Full screen'}</button>}
          <button onClick={() => setTurn(turn + 1)}>Next picture</button>
          <button onClick={onClose}>Close</button>
        </nav>
      </div>
    </FullView>
  )
}

function setAddress(hash: string) {
  window.history.replaceState(null, '', location.pathname + hash)
}

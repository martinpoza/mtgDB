import { useCallback, useEffect, useRef, useState } from 'react'
import { api, largeOf, money, type Currency, type Entry, type Page } from './api'
import { slide } from './sound'
import { artOf, lightOf } from './World'

const EACH = 9000

/** The best cards, one after another, on the whole screen. */
export function Showcase({ deck, name, currency, onClose }: {
  deck: string | null // null: the whole collection
  name: string
  currency: Currency
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const screen = useRef<HTMLDivElement>(null)
  const [cards, setCards] = useState<Entry[]>([])
  const [at, setAt] = useState(0)
  const [playing, setPlaying] = useState(true)
  const [quiet, setQuiet] = useState(false) // nobody has moved for a while
  const [prices, setPrices] = useState(() => localStorage.getItem('showcase-prices') !== 'off')
  const [error, setError] = useState('')
  const close = useRef(onClose)
  close.current = onClose

  useEffect(() => {
    api<Page>(`/collection?limit=60&sort=${currency === 'usd' ? 'price_usd' : 'price'}${deck ? `&deck=${deck}` : ''}`)
      .then((page) => {
        const seen = new Set<string>()
        const best = page.items.filter((e) => e.image && !seen.has(e.oracle_id) && seen.add(e.oracle_id))
        setCards(best.sort((a, b) => (deck ? b.commander - a.commander : 0)).slice(0, 40))
      }).catch((e) => setError(e.message))
  }, [deck, currency])

  useEffect(() => {
    const element = dialog.current!
    if (!element.open) element.showModal()
    let awake: WakeLockSentinel | undefined
    let gone = false
    navigator.wakeLock?.request('screen').then((lock) => { if (gone) lock.release(); else awake = lock }).catch(() => {})
    screen.current!.requestFullscreen?.().catch(() => {}) // Phones and some browsers do not allow it.
    // Leaving the full screen with Escape also ends the showcase.
    const changed = () => { if (!document.fullscreenElement) close.current() }
    document.addEventListener('fullscreenchange', changed)
    return () => {
      gone = true
      document.removeEventListener('fullscreenchange', changed)
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
      awake?.release().catch(() => {})
      element.close()
    }
  }, [])

  const go = useCallback((step: number) => {
    slide(0.6)
    setAt((now) => (now + step + cards.length) % cards.length)
  }, [cards.length])

  useEffect(() => {
    if (!playing || cards.length < 2) return
    const timer = setTimeout(() => go(1), EACH)
    return () => clearTimeout(timer)
  }, [playing, at, cards.length, go])

  useEffect(() => {
    let timer = 0
    const moved = () => {
      setQuiet(false)
      clearTimeout(timer)
      timer = window.setTimeout(() => setQuiet(true), 3000)
    }
    moved()
    for (const kind of ['pointermove', 'pointerdown', 'keydown']) addEventListener(kind, moved)
    return () => {
      clearTimeout(timer)
      for (const kind of ['pointermove', 'pointerdown', 'keydown']) removeEventListener(kind, moved)
    }
  }, [])

  const card = cards[at]
  // The next picture is fetched beforehand.
  const next = cards[(at + 1) % cards.length]?.image
  useEffect(() => { if (next) new Image().src = largeOf(next) }, [next])
  return (
    <dialog id="showcase" ref={dialog} aria-label={`Showcase of ${name}`} data-quiet={quiet || undefined}
      style={{ '--light': lightOf(card?.colors ?? '') } as React.CSSProperties}
      onCancel={(e) => { e.preventDefault(); onClose() }}
      onKeyDown={(e) => {
        if (!cards.length) return
        if (e.key === 'ArrowRight') go(1)
        if (e.key === 'ArrowLeft') go(-1)
      }}>
      <div className="show-screen" ref={screen}>
      {card?.image && (
        <div className="show" key={card.id}>
          <img className="show-art" src={artOf(card.image)} alt="" />
          <div className="show-stage"><div className={`show-card ${card.finish !== 'nonfoil' ? 'foil' : ''}`} data-loaded="">
            <img src={largeOf(card.image)} alt="" />
          </div></div>
          <div className="show-text">
            <h2>{(card.lang === 'es' && card.name_es) || card.name}</h2>
            {prices && <p className="holder-price">{money(card[currency], currency)}</p>}
            <p>{card.set_name}{card.deck && !deck && `, in ${card.deck}`}</p>
            {card.artist && <p className="credit">Art by {card.artist}</p>}
          </div>
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <nav className="holder-nav">
        <button aria-pressed={prices} onClick={() => {
          localStorage.setItem('showcase-prices', prices ? 'off' : 'on')
          setPrices(!prices)
        }}>{prices ? 'Hide prices' : 'Show prices'}</button>
        <button disabled={cards.length < 2} onClick={() => go(-1)}>Previous</button>
        <button onClick={() => setPlaying(!playing)}>{playing ? 'Pause' : 'Play'}</button>
        <button disabled={cards.length < 2} onClick={() => go(1)}>Next</button>
        <button onClick={onClose}>Close</button>
      </nav>
      </div>
    </dialog>
  )
}

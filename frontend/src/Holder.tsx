import { useEffect, useRef } from 'react'
import { CONDITIONS, FINISHES, largeOf, money, type Currency, type Entry } from './api'
import { slide } from './sound'
import { artOf, lightOf } from './World'
import { isStill } from './motion'

/** One card, big, to turn in the hand. */
export function Holder({ entry, list, currency, onChange, onEdit, onClose }: {
  entry: Entry
  list: Entry[] // to go to the next one
  currency: Currency
  onChange: (entry: Entry) => void
  onEdit: () => void
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const card = useRef<HTMLDivElement>(null)
  const at = list.findIndex((e) => e.id === entry.id)
  const go = (step: number) => {
    const next = at >= 0 ? list[at + step] : undefined
    if (next) { slide(); onChange(next) }
  }

  useEffect(() => {
    const element = dialog.current!
    if (!element.open) element.showModal()
    return () => element.close()
  }, [])

  // The card follows the hand: it leans to the mouse or the phone, and turns when dragged.
  useEffect(() => {
    const element = card.current!
    const still = isStill()
    const lean = { x: 0, y: 0 }
    const now = { x: 0, y: 0 }
    let turned = 0
    let grabbed: { id: number; x: number; from: number } | null = null
    let level: { beta: number; gamma: number } | null = null
    let frame = 0

    const paint = () => {
      element.style.setProperty('--turn', `${now.y}deg`)
      element.style.setProperty('--tip', `${now.x}deg`)
      element.style.setProperty('--x', `${50 + Math.sin(now.y * Math.PI / 180) * 130}%`)
      element.style.setProperty('--y', `${50 + now.x * 3}%`)
    }
    function loop() {
      const speed = grabbed ? 0.4 : 0.1
      now.x += (lean.x - now.x) * speed
      now.y += (turned + lean.y - now.y) * speed
      paint()
      frame = requestAnimationFrame(loop)
    }
    function move(event: PointerEvent) {
      if (grabbed?.id === event.pointerId) {
        turned = grabbed.from + (event.clientX - grabbed.x) * 0.55
      } else if (event.pointerType === 'mouse' && !still) {
        lean.y = ((event.clientX / innerWidth) * 2 - 1) * 20
        lean.x = -((event.clientY / innerHeight) * 2 - 1) * 14
      }
      if (still) { now.y = turned; paint() }
    }
    function grab(event: PointerEvent) {
      element.setPointerCapture(event.pointerId)
      grabbed = { id: event.pointerId, x: event.clientX, from: turned }
    }
    function drop() {
      if (!grabbed) return
      grabbed = null
      turned = Math.round(turned / 180) * 180 // Shows the nearest side.
      if (still) { now.y = turned; paint() }
    }
    function tilt(event: DeviceOrientationEvent) {
      if (event.beta === null || event.gamma === null) return
      level ??= { beta: event.beta, gamma: event.gamma }
      // However the phone is held, that becomes the middle.
      level.beta += (event.beta - level.beta) * 0.01
      level.gamma += (event.gamma - level.gamma) * 0.01
      const limit = (v: number, most: number) => Math.max(-most, Math.min(most, v))
      lean.y = limit((event.gamma - level.gamma) * 0.9, 28)
      lean.x = limit(-(event.beta - level.beta) * 0.7, 20)
    }
    element.addEventListener('pointerdown', grab)
    addEventListener('pointermove', move, { passive: true })
    addEventListener('pointerup', drop)
    addEventListener('pointercancel', drop)
    if (!still) { addEventListener('deviceorientation', tilt); loop() }
    return () => {
      cancelAnimationFrame(frame)
      element.removeEventListener('pointerdown', grab)
      removeEventListener('pointermove', move)
      removeEventListener('pointerup', drop)
      removeEventListener('pointercancel', drop)
      removeEventListener('deviceorientation', tilt)
    }
  }, [entry.id])

  const name = (entry.lang === 'es' && entry.name_es) || entry.name
  const other = entry.name.includes(' // ') ? entry.image?.replace('/front/', '/back/') : undefined

  return (
    <dialog id="holder" ref={dialog} aria-label={name} style={{ '--light': lightOf(entry.colors) } as React.CSSProperties}
      onCancel={(e) => { e.preventDefault(); onClose() }}
      onKeyDown={(e) => { if (e.key === 'ArrowRight') go(1); if (e.key === 'ArrowLeft') go(-1) }}>
      {entry.image && <img className="holder-art" key={entry.image} src={artOf(entry.image)} alt="" />}
      <div className="holder-stage">
        <div className="held" ref={card} key={entry.id}>
          <div className="held-card">
            <span className={`side front ${entry.finish !== 'nonfoil' ? 'foil' : ''}`} data-loaded="">
              {entry.image ? (
                // The one of the list is there at once, and the sharp one covers it.
                <><img src={entry.image} alt={name} draggable={false} />
                  <img src={largeOf(entry.image)} alt="" draggable={false} onError={(e) => e.currentTarget.remove()} /></>
              ) : name}
            </span>
            <span className="side back" aria-hidden="true"><b>mtgDB</b>
              {other && <img src={largeOf(other)} alt="" draggable={false} onError={(e) => e.currentTarget.remove()} />}
            </span>
          </div>
        </div>
      </div>
      <div className="holder-text">
        <h2>{name}</h2>
        <p className="holder-price">{!entry.confirmed && entry[currency] !== null && '~'}{money(entry[currency], currency)}</p>
        <p>{entry.type_line}</p>
        <p>{entry.confirmed ? `${entry.set_name}, ${entry.collector_number}` : 'Edition to check'}</p>
        <p>{[entry.quantity > 1 && `${entry.quantity} copies`, CONDITIONS[entry.condition],
          entry.finish !== 'nonfoil' && FINISHES[entry.finish]].filter(Boolean).join(', ')}</p>
        <p className="lit">{entry.commander ? `Commander of ${entry.deck}` : entry.deck ? `In ${entry.deck}` : 'Single, not in a deck'}
          {entry.location && `, ${entry.location}`}</p>
        {entry.notes && <p>{entry.notes}</p>}
        <div className="holder-actions">
          <button className="primary" onClick={onEdit}>Edit this card</button>
          <a href={entry.scryfall_uri} target="_blank" rel="noreferrer">View on Scryfall</a>
        </div>
        {entry.artist && <p className="credit">Art by {entry.artist}</p>}
      </div>
      <nav className="holder-nav">
        {at >= 0 && list.length > 1 && <>
          <button disabled={at === 0} onClick={() => go(-1)}>Previous</button>
          <button disabled={at === list.length - 1} onClick={() => go(1)}>Next</button>
        </>}
        <button onClick={onClose}>Close</button>
      </nav>
      <p className="holder-hint">Drag the card to turn it</p>
    </dialog>
  )
}

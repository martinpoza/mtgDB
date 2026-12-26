import { useEffect, useRef, useState } from 'react'
import { api, largeOf, money, type Currency, type Deck } from './api'
import { Dialog } from './Dialog'
import type { DeckCard } from './hands'
import { artOf, colorsOf, lightOf } from './World'

const WIDE = 1200
const TALL = 1500
const EDGE = 72

const load = (src: string) => new Promise<HTMLImageElement | null>((done) => {
  const image = new Image()
  image.crossOrigin = 'anonymous' // Without it, the picture could not be saved.
  image.onload = () => done(image)
  image.onerror = () => done(null)
  // Another address than on the page, whose copy was kept without permission to draw it.
  image.src = `${src}${src.includes('?') ? '&' : '?'}share`
})

/** As Moxfield, Archidekt and mtgDB itself read it. */
export const asText = (cards: DeckCard[]) => cards.map((c) =>
  `${c.quantity} ${c.name}${c.confirmed ? ` (${c.set_code.toUpperCase()}) ${c.collector_number}${c.finish === 'nonfoil' ? '' : ' *F*'}` : ''}`).join('\n')

async function paint(canvas: HTMLCanvasElement, deck: Deck, cards: DeckCard[], currency: Currency, value: boolean) {
  const seen = new Set<string>()
  const best = cards.filter((c) => c.image && !seen.has(c.oracle_id) && seen.add(c.oracle_id)).slice(0, 7)
  const [art, ...pictures] = await Promise.all([
    deck.face?.image ? load(artOf(deck.face.image)) : null, ...best.map((c) => load(largeOf(c.image!)))])
  await Promise.all(['400 100px "Bodoni Moda Variable"', '350 30px "Jost Variable"'].map((f) => document.fonts.load(f)))
  const pen = canvas.getContext('2d')!
  canvas.width = WIDE
  canvas.height = TALL
  pen.fillStyle = '#000'
  pen.fillRect(0, 0, WIDE, TALL)
  if (art) {
    const scale = Math.max(WIDE / art.width, 760 / art.height)
    pen.globalAlpha = 0.75
    pen.drawImage(art, (WIDE - art.width * scale) / 2, 0, art.width * scale, art.height * scale)
    pen.globalAlpha = 1
  }
  const fade = pen.createLinearGradient(0, 0, 0, 900)
  for (const [at, dark] of [[0, 0.25], [0.35, 0.3], [0.8, 0.96], [1, 1]]) fade.addColorStop(at, `rgb(0 0 0 / ${dark})`)
  pen.fillStyle = fade
  pen.fillRect(0, 0, WIDE, TALL)

  const colors = colorsOf(deck)
  const display = (size: number) => `400 ${size}px "Bodoni Moda Variable", serif`
  const text = (size: number) => `350 ${size}px "Jost Variable", sans-serif`
  pen.fillStyle = '#ece5d8'
  let size = 128
  pen.font = display(size)
  while (pen.measureText(deck.name).width > WIDE - EDGE * 2 && size > 44) pen.font = display(size -= 4)
  pen.fillText(deck.name, EDGE, 460, WIDE - EDGE * 2)
  pen.font = text(32)
  const leaders = cards.filter((c) => c.commander).map((c) => c.name)
  if (leaders.length) {
    pen.fillStyle = '#e3c795'
    pen.fillText([...new Set(leaders)].join(' and '), EDGE, 518, WIDE - EDGE * 2)
  }
  pen.fillStyle = 'rgb(236 229 216 / 0.8)'
  pen.fillText(`${deck.cards} cards${value ? `, ${money(deck[currency], currency)}` : ''}`, EDGE, 566)
  ;[...colors].forEach((c, i) => {
    pen.fillStyle = `rgb(${lightOf(c)})`
    pen.beginPath()
    pen.arc(WIDE - EDGE - 12 - i * 40, 555, 11, 0, 7)
    pen.fill()
  })

  // The first card is bigger, with the others beside it. Always whole and in their own shape.
  const draw = (image: HTMLImageElement | null, x: number, y: number, w: number) => {
    if (!image) return
    const h = w * 680 / 488
    pen.save()
    pen.beginPath()
    pen.roundRect(x, y, w, h, w * 0.0475)
    pen.clip()
    pen.drawImage(image, x, y, w, h)
    pen.restore()
  }
  // Two rows of small cards are as tall as the big one.
  const gap = 22
  const big = 405.5
  const small = (WIDE - EDGE * 2 - big - gap * 3) / 3
  draw(pictures[0], EDGE, 660, big)
  pictures.slice(1).forEach((p, i) => draw(p, EDGE + big + gap + (i % 3) * (small + gap), 660 + Math.floor(i / 3) * (small * 680 / 488 + gap), small))

  pen.strokeStyle = 'rgb(236 228 212 / 0.25)'
  pen.beginPath()
  pen.moveTo(EDGE, 1340)
  pen.lineTo(WIDE - EDGE, 1340)
  pen.stroke()
  pen.fillStyle = '#ece5d8'
  pen.font = display(42)
  pen.fillText('mtgDB', EDGE, 1408)
  pen.fillStyle = 'rgb(236 229 216 / 0.6)'
  pen.font = text(21)
  pen.textAlign = 'right'
  if (deck.face?.artist) pen.fillText(`Art by ${deck.face.artist}`, WIDE - EDGE, 1390)
  pen.fillText('Card images ™ & © Wizards of the Coast. Unofficial fan content.', WIDE - EDGE, 1422)
  pen.textAlign = 'left'
  return pictures.every(Boolean)
}

export function ShareDialog({ deck, currency, onClose }: { deck: Deck; currency: Currency; onClose: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [cards, setCards] = useState<DeckCard[] | null>(null)
  const [value, setValue] = useState(false)
  const [ready, setReady] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  useEffect(() => { api<DeckCard[]>(`/decks/${deck.id}/cards`).then(setCards).catch((e) => setError(e.message)) }, [deck.id])
  useEffect(() => {
    if (!cards) return
    let current = true
    // Drawn apart, so that two drawings never mix.
    const sheet = document.createElement('canvas')
    paint(sheet, deck, cards, currency, value).then((whole) => {
      if (!current || !canvas.current) return
      canvas.current.width = WIDE
      canvas.current.height = TALL
      canvas.current.getContext('2d')!.drawImage(sheet, 0, 0)
      setReady(true)
      setError(whole ? '' : 'Some card pictures could not be loaded. Check your internet connection.')
    }).catch((e) => current && setError(e.message))
    return () => { current = false }
  }, [cards, deck, currency, value])

  const file = () => new Promise<File>((done, fail) => canvas.current!.toBlob((blob) => (blob
    ? done(new File([blob], `${deck.name.replace(/[^\p{L}\p{N} _-]/gu, '') || 'deck'}.jpg`, { type: 'image/jpeg' }))
    : fail(new Error('The picture could not be made.'))), 'image/jpeg', 0.92))

  async function save() {
    try {
      const picture = await file()
      const link = document.createElement('a')
      link.href = URL.createObjectURL(picture)
      link.download = picture.name
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 10_000)
      setMessage('The picture is in your downloads.')
    } catch (e) {
      setError((e as Error).message)
    }
  }
  async function send() {
    try {
      await navigator.share({ files: [await file()], title: deck.name })
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setError('This browser could not share it. Save the picture and send it yourself.')
    }
  }
  const canSend = !!navigator.canShare?.({ files: [new File([''], 'a.jpg', { type: 'image/jpeg' })] })

  return (
    <Dialog title={`Share ${deck.name}`} onClose={onClose}>
      <div className="share">
        <canvas ref={canvas} width={WIDE} height={TALL} role="img" aria-label={`Picture of ${deck.name} with its best cards`} />
        {!ready && !error && <p className="waiting" role="status">Drawing the picture<i /><i /><i /></p>}
        <label className="check"><input type="checkbox" checked={value} onChange={(e) => setValue(e.target.checked)} />Show what the deck is worth</label>
        {message && <p className="success" role="status">{message}</p>}
        {error && <p className="error" role="alert">{error}</p>}
      </div>
      <footer>
        <button disabled={!cards} onClick={() => navigator.clipboard.writeText(asText(cards!))
          .then(() => setMessage('The card list is copied. Paste it wherever you like.'))
          .catch(() => setError('The list could not be copied.'))}>Copy the card list</button>
        <button className={canSend ? undefined : 'primary'} disabled={!ready} onClick={save}>Save the picture</button>
        {canSend && <button className="primary" disabled={!ready} onClick={send}>Send it</button>}
      </footer>
    </Dialog>
  )
}

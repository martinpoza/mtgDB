import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { api, FINISHES, money, plural, small, type Currency, type Deck, type Finish, type ListedCard } from './api'
import { Dialog } from './Dialog'
import { ReviewList } from './ReviewList'

const SAVED = 'scanned' // Closing the window by mistake loses nothing.
const RATIO = 63 / 88
const HEIGHT = 0.86 // of the picture, that the frame takes
const MARGIN = 0.03 // around the frame, since nobody places a card perfectly
const LOOK = 250 // ms between looks at the camera
const STILL = 7 // average change between two looks, out of 255
const [TINY_W, TINY_H] = [24, 34]

/** The part of the camera picture inside the frame. */
function framed(video: HTMLVideoElement) {
  const h = Math.min(video.videoHeight * HEIGHT, (video.videoWidth * 0.92) / RATIO)
  const w = h * RATIO
  return { w, h, x: (video.videoWidth - w) / 2, y: (video.videoHeight - h) / 2 }
}

const toBlob = (canvas: HTMLCanvasElement) =>
  new Promise<Blob>((done, fail) => canvas.toBlob((b) => (b ? done(b) : fail(new Error('The picture could not be read.'))), 'image/jpeg', 0.92))

/** Photos from a phone are much bigger than needed. */
async function shrink(file: File): Promise<Blob> {
  try {
    const picture = await createImageBitmap(file)
    const scale = Math.min(1600 / Math.max(picture.width, picture.height), 1)
    const canvas = document.createElement('canvas')
    canvas.width = picture.width * scale
    canvas.height = picture.height * scale
    canvas.getContext('2d')!.drawImage(picture, 0, 0, canvas.width, canvas.height)
    return await toBlob(canvas)
  } catch {
    return file
  }
}

function download(name: string, text: string, type: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([text], { type }))
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

const asText = (rows: ListedCard[]) => rows.map((r) =>
  `${r.quantity} ${r.name}${r.card_id ? ` (${r.set_code.toUpperCase()}) ${r.collector_number}` : ''}${
    r.finish === 'foil' ? ' *F*' : r.finish === 'etched' ? ' *E*' : ''}`).join('\n')

function asCsv(rows: ListedCard[]) {
  const field = (v: string | number) => (/[",\n]/.test(String(v)) ? `"${String(v).replaceAll('"', '""')}"` : v)
  return ['quantity,name,set,collector_number,finish,condition,lang', ...rows.map((r) => [
    r.quantity, r.name, r.card_id ? r.set_code : '', r.card_id ? r.collector_number : '', r.finish, r.condition, r.lang,
  ].map(field).join(','))].join('\n')
}

const same = (a: ListedCard, b: ListedCard) =>
  a.oracle_id === b.oracle_id && a.card_id === b.card_id && a.finish === b.finish && a.lang === b.lang

function saved(): ListedCard[] {
  try {
    return JSON.parse(localStorage.getItem(SAVED) ?? '[]')
  } catch {
    return []
  }
}

/** Reads cards with the camera or from photos, and adds them all together at the end. */
export function ScanDialog({ decks, initialDeck, currency, onAdded, onClose }: {
  decks: Deck[]
  initialDeck: string
  currency: Currency
  onAdded: (message: string) => void
  onClose: () => void
}) {
  const [rows, setRows] = useState<ListedCard[]>(saved)
  const [last, setLast] = useState<ListedCard | null>(null)
  const [finish, setFinish] = useState<Finish>('nonfoil')
  const [camera, setCamera] = useState<'starting' | 'on' | 'off'>('starting')
  const [hint, setHint] = useState('')
  const [reading, setReading] = useState('')
  const [deck, setDeck] = useState(initialDeck)
  const [newDeck, setNewDeck] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const video = useRef<HTMLVideoElement>(null)
  const wanted = useRef(finish)
  wanted.current = finish

  useEffect(() => {
    if (rows.length) localStorage.setItem(SAVED, JSON.stringify(rows))
    else localStorage.removeItem(SAVED)
  }, [rows])

  const take = useCallback((card: ListedCard) => {
    setLast(card)
    setRows((old) => {
      const twin = old.findIndex((r) => same(r, card))
      return twin === -1 ? [card, ...old] : old.map((r, i) => (i === twin ? { ...r, quantity: r.quantity + 1 } : r))
    })
  }, [])

  // The camera, for as long as the window is open.
  useEffect(() => {
    let stream: MediaStream | undefined
    let closed = false
    api('/scan').catch((e) => !closed && setError(e.message)) // Gets the reader ready.
    if (!navigator.mediaDevices?.getUserMedia) {
      setCamera('off')
      return
    }
    navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } },
    }).then((s) => {
      if (closed) return s.getTracks().forEach((t) => t.stop())
      stream = s
      video.current!.srcObject = s
      setCamera('on')
    }).catch(() => !closed && setCamera('off'))
    return () => { closed = true; stream?.getTracks().forEach((t) => t.stop()) }
  }, [])

  // Looks at the camera, and reads a card when the picture is still and not the one just read.
  useEffect(() => {
    if (camera !== 'on') return
    let closed = false
    let timer = 0
    let before: Uint8ClampedArray | null = null
    let read: Uint8ClampedArray | null = null // the picture of the card just read
    let known = '' // that card, so that a hand that moves does not add it twice
    let misses = 0
    const tiny = document.createElement('canvas')
    tiny.width = TINY_W
    tiny.height = TINY_H
    const canvas = document.createElement('canvas')
    const change = (a: Uint8ClampedArray, b: Uint8ClampedArray) => {
      let sum = 0
      for (let i = 1; i < a.length; i += 4) sum += Math.abs(a[i] - b[i]) // Green is enough.
      return sum / (TINY_W * TINY_H)
    }

    async function look() {
      const v = video.current
      if (v?.videoWidth && !document.hidden) {
        const { x, y, w, h } = framed(v)
        const context = tiny.getContext('2d', { willReadFrequently: true })!
        context.drawImage(v, x, y, w, h, 0, 0, TINY_W, TINY_H)
        const now = context.getImageData(0, 0, TINY_W, TINY_H).data
        const still = before && change(now, before) < STILL
        before = now
        if (still && !(read && change(now, read) < STILL)) {
          const [mx, my] = [w * MARGIN, h * MARGIN]
          canvas.width = w + 2 * mx
          canvas.height = h + 2 * my
          canvas.getContext('2d')!.drawImage(v, x - mx, y - my, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height)
          try {
            const card = await api<ListedCard | null>(`/scan?framed=true&finish=${wanted.current}`, 'POST', await toBlob(canvas))
            if (closed) return
            setError('')
            if (card) {
              read = now
              misses = 0
              setHint('')
              if (card.oracle_id !== known) {
                known = card.oracle_id
                take(card)
                navigator.vibrate?.(60)
              }
            } else {
              if (++misses === 3) setHint('Fill the frame with the card, straight and without reflections.')
              if (misses >= 3) await new Promise((done) => setTimeout(done, 1200)) // Perhaps there is no card.
            }
          } catch (e) {
            if (closed) return
            setError((e as Error).message)
            await new Promise((done) => setTimeout(done, 2000))
          }
        }
      }
      if (!closed) timer = window.setTimeout(look, LOOK)
    }
    look()
    return () => { closed = true; clearTimeout(timer) }
  }, [camera, take])

  async function readPhotos(files: File[]) {
    const failed: string[] = []
    setError('')
    for (const [i, file] of files.entries()) {
      setReading(`Reading photo ${i + 1} of ${files.length}…`)
      try {
        const card = await api<ListedCard | null>(`/scan?finish=${wanted.current}`, 'POST', await shrink(file))
        if (card) take(card)
        else failed.push(file.name)
      } catch (e) {
        failed.push(file.name)
        setError((e as Error).message)
      }
    }
    setReading('')
    if (failed.length) setError(`No card was recognised in ${failed.join(', ')}. Take one card per photo, close and in focus.`)
  }

  const total = rows.reduce((sum, r) => sum + r.quantity, 0)
  const value = rows.reduce((sum, r) => sum + r.quantity * (r[currency] ?? 0), 0)

  async function save(event: FormEvent) {
    event.preventDefault()
    setSaving(true)
    try {
      await api('/import', 'POST', {
        items: rows, new_deck: newDeck ?? '', deck_id: newDeck === null ? decks.find((d) => d.name === deck)?.id ?? null : null,
      })
      localStorage.removeItem(SAVED)
      onAdded(`Added ${plural(total, 'card')} to ${newDeck?.trim() || deck || 'your singles'}.`)
    } catch (e) {
      setError((e as Error).message)
      setSaving(false)
    }
  }

  return (
    <Dialog title="Scan cards" onClose={onClose}>
      <form onSubmit={save} className="scan">
        {camera !== 'off' && (
          <div className="camera">
            <video ref={video} autoPlay muted playsInline aria-label="Camera" />
            <i className="frame" />
          </div>
        )}
        <div className="scan-result" role="status">
          {last ? (
            <>
              {last.image && <img src={small(last.image)} alt="" />}
              <span className="row-name">{last.name}
                <small>{last.card_id ? `${last.set_code.toUpperCase()} ${last.collector_number}` : 'Edition to check'}, {money(last[currency], currency)}</small></span>
              <button type="button" onClick={() => take({ ...last, quantity: 1 })}>One more copy</button>
            </>
          ) : <p>{camera === 'on' ? 'Hold a card inside the frame. It is added by itself, and then you show the next one.'
            : camera === 'starting' ? 'Allow the camera to start.'
              : isSecureContext ? 'The camera is not available. Allow it in the browser and open this window again, or use photos.'
                : 'The live camera needs a secure address. Use photos here.'}</p>}
        </div>
        {hint && <p className="hint">{hint}</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="fields">
          <label className="wide">The next cards are
            <select value={finish} onChange={(e) => setFinish(e.target.value as Finish)}>
              {Object.entries(FINISHES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label className="wide">Or use photos, one card in each
            <input type="file" accept="image/*" multiple disabled={!!reading} onChange={(e) => {
              const files = [...e.target.files!]
              e.target.value = ''
              readPhotos(files)
            }} />
          </label>
        </div>
        {reading && <p role="status">{reading}</p>}
        {!!rows.length && (
          <>
            <p className="found"><strong>{plural(total, 'card')}, {money(value, currency)}</strong></p>
            <ReviewList rows={rows} showSingles={false} onChange={setRows} />
            <div className="deck-actions">
              <button type="button" className="flush" onClick={() => download('cards.txt', asText(rows), 'text/plain')}>Save as text</button>
              <button type="button" onClick={() => download('cards.csv', `\ufeff${asCsv(rows)}`, 'text/csv')}>Save as CSV</button>
              <button type="button" className="quiet" onClick={() => { setRows([]); setLast(null) }}>Empty the list</button>
            </div>
            <label>Add them to
              <select value={newDeck === null ? deck && `deck:${deck}` : 'new'} onChange={(e) => {
                setNewDeck(e.target.value === 'new' ? '' : null)
                setDeck(e.target.value.startsWith('deck:') ? e.target.value.slice(5) : '')
              }}>
                <option value="">Singles, not in a deck</option>
                {decks.map((d) => <option key={d.id} value={`deck:${d.name}`}>{d.name}</option>)}
                <option value="new">Create a new deck…</option>
              </select>
            </label>
            {newDeck !== null && (
              <label>Name of the new deck
                <input autoFocus required maxLength={100} pattern=".*\S.*" title="Write a name" value={newDeck}
                  onChange={(e) => setNewDeck(e.target.value)} />
              </label>
            )}
            <footer><button className="primary" disabled={saving || !!reading}>Add {plural(total, 'card')}</button></footer>
          </>
        )}
      </form>
    </Dialog>
  )
}

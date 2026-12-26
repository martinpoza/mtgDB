import { useEffect, useRef } from 'react'
import type { Deck, Summary } from './api'

const LIGHT: Record<string, string> = { W: '255 224 163', U: '77 153 255', B: '168 128 224', R: '255 92 56', G: '82 219 133' }

/** Only the picture of a card. */
export const artOf = (image: string) => image.replace(/\/(normal|large|small)\//, '/art_crop/')

/** The address of a picture that has to be drawn on a canvas. It differs from the one on the page,
 *  whose copy was kept without permission to draw it. */
export const drawable = (src: string) => `${src}${src.includes('?') ? '&' : '?'}share`

/** The colors a deck really plays, and not those of one odd card. */
export function colorsOf(summary: Summary) {
  const most = Math.max(...[...'WUBRG'].map((c) => summary.colors[c] ?? 0))
  return [...'WUBRG'].filter((c) => (summary.colors[c] ?? 0) > most * 0.08).join('')
}

/** The light of one or two colors, as RGB for CSS. */
export const lightOf = (colors: string, which = 0) => LIGHT[colors[which % (colors.length || 1)]] ?? '227 199 149'

/** Fills the page with the art of the open deck. The first page never shows it. */
export function World({ deck }: { deck: Deck | undefined }) {
  const layer = useRef<HTMLDivElement>(null)
  const colors = deck ? colorsOf(deck) : ''

  useEffect(() => {
    const scrolled = () => {
      const depth = Math.min(1, Math.max(0, (scrollY / innerHeight - 0.3) * 2))
      layer.current?.style.setProperty('opacity', String(depth))
    }
    scrolled()
    addEventListener('scroll', scrolled, { passive: true })
    return () => removeEventListener('scroll', scrolled)
  }, [])

  return (
    <div className="world" ref={layer} aria-hidden="true"
      style={{ '--light': lightOf(colors), '--light-2': lightOf(colors, 1) } as React.CSSProperties}>
      {deck?.face?.image && <div className="world-art" key={deck.id}><img src={artOf(deck.face.image)} alt="" /></div>}
    </div>
  )
}

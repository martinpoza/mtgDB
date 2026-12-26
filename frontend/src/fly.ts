import { flushSync } from 'react-dom'
import { isStill } from './motion'

const NAME = 'held-card'
let pressed: HTMLElement | null = null
let home: HTMLElement | null = null

/** Remembers which card picture was pressed, so that it can fly from there. */
export function notePress(target: EventTarget | null) {
  const button = (target as HTMLElement | null)?.closest?.('button')
  pressed = button?.querySelector<HTMLElement>('.art, .slab, img') ?? null
}

/** Makes a change in which the card travels between its place on the page and the element named held-card. */
function travel(before: HTMLElement | null, change: () => void, after: () => HTMLElement | null) {
  const still = isStill()
  if (!document.startViewTransition || still || document.hidden) return change()
  if (before) before.style.viewTransitionName = NAME
  let landed: HTMLElement | null = null
  const flight = document.startViewTransition(() => {
    if (before) before.style.viewTransitionName = ''
    flushSync(change)
    landed = after()
    if (landed) landed.style.viewTransitionName = NAME
  })
  flight.finished.catch(() => {}).finally(() => { if (landed) landed.style.viewTransitionName = '' })
}

const visible = (element: HTMLElement | null) => {
  if (!element?.isConnected) return null
  const box = element.getBoundingClientRect()
  return box.bottom > 0 && box.top < innerHeight && box.width ? element : null
}

export function flyOut(change: () => void) {
  home = visible(pressed)
  pressed = null
  travel(home, change, () => null)
}
/** Back to where it came from, if that place is still there. */
export function flyHome(change: () => void) {
  travel(null, change, () => visible(home))
}

import type { Entry } from './api'

/** One physical card of the deck. */
export interface Piece { key: number; card: DeckCard }
export type DeckCard = Entry & { cmc: number }

const front = (card: DeckCard) => card.type_line.split(' // ')[0]
export const isLand = (card: DeckCard) => /\bLand\b/.test(front(card))
/** Goes to the graveyard when it is played. */
export const isSpent = (card: DeckCard) => /\b(Instant|Sorcery)\b/.test(front(card))

export function shuffle<T>(cards: T[]): T[] {
  const mixed = [...cards]
  for (let i = mixed.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[mixed[i], mixed[j]] = [mixed[j], mixed[i]]
  }
  return mixed
}

/** The deck as single cards, without the commander, which starts outside. */
export function pieces(cards: DeckCard[]): { library: Piece[]; command: Piece[] } {
  let key = 0
  const library: Piece[] = []
  const command: Piece[] = []
  for (const card of cards) {
    for (let i = 0; i < card.quantity; i++) (card.commander && i === 0 ? command : library).push({ key: key++, card })
  }
  return { library, command }
}

/** What to expect from the deck, from thousands of hands. */
export function odds(library: Piece[], times = 10_000) {
  const land = library.map((p) => isLand(p.card))
  let good = 0
  let third = 0
  let lands = 0
  for (let n = 0; n < times; n++) {
    // Only the first ten cards matter: the hand and three draws.
    const deck = [...land]
    let hand = 0
    let early = 0
    for (let i = 0; i < Math.min(10, deck.length); i++) {
      const j = i + Math.floor(Math.random() * (deck.length - i))
      ;[deck[i], deck[j]] = [deck[j], deck[i]]
      if (deck[i]) { early++; if (i < 7) hand++ }
    }
    lands += hand
    if (hand >= 2 && hand <= 4) good++
    if (early >= 3) third++
  }
  return { lands: lands / times, good: good / times, third: third / times }
}

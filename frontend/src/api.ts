export type Finish = 'nonfoil' | 'foil' | 'etched'
export type Lang = 'en' | 'es'
export type Currency = 'eur' | 'usd'

export interface Entry {
  id: number
  card_id: string
  oracle_id: string
  quantity: number
  finish: Finish
  condition: string
  lang: Lang
  location: string
  deck_id: number | null
  deck: string | null
  confirmed: number
  notes: string
  name: string
  name_es: string | null
  set_code: string
  set_name: string
  collector_number: string
  rarity: string
  type_line: string
  mana_cost: string
  colors: string
  artist: string
  scryfall_uri: string
  image: string | null
  eur: number | null
  usd: number | null
}

export interface Printing {
  id: string
  name: string
  name_es: string | null
  set_code: string
  set_name: string
  collector_number: string
  released_at: string
  finishes: string
  image: string | null
  image_es: string | null
  eur: number | null
  eur_foil: number | null
  eur_etched: number | null
  usd: number | null
  usd_foil: number | null
  usd_etched: number | null
}

/** A set, and how many of the listed cards it has. */
export interface Edition {
  code: string
  name: string
  released_at: string
  cards: number
}

export interface NameMatch {
  oracle_id: string
  name: string
  matched: string
  lang: Lang
  type_line: string
  image: string | null
}

/** How many of the matching cards are in a deck. Without a name: in none. */
export interface Place {
  name: string | null
  cards: number
}

/** Totals of a deck, of the singles or of everything. */
export interface Summary {
  cards: number
  eur: number
  usd: number
  unconfirmed: number
  colors: Record<string, number>
  covers: string[] // images of the most valuable cards
}

export interface Deck extends Summary {
  id: number
  name: string
}

/** An official preconstructed deck. */
export interface Precon {
  file: string
  name: string
  type: string
  set_name: string
  released_at: string
}

/** A line of an imported list. With a problem, the rest is missing. */
export interface ListedCard {
  line: string
  problem: string | null
  note: string | null
  quantity: number
  oracle_id: string
  card_id: string | null
  name: string
  set_code: string
  collector_number: string
  finish: Finish
  condition: string
  lang: Lang
  image: string | null
  singles: number // copies already owned that are in no deck
  eur: number | null
  usd: number | null
}

export interface Page {
  entries: number
  cards: number
  eur: number
  usd: number
  items: Entry[]
  featured: Entry | null
  places: Place[]
}

/** A card found among all of Magic, owned or not. */
export interface CatalogCard {
  card_id: string
  oracle_id: string
  name: string
  type_line: string
  set_name: string
  finishes: string
  image: string | null
  eur: number | null
  usd: number | null
  owned: number
}

export type ResultGroup = { title: string; total: number; copies: number } & (
  | { scope: 'collection'; items: Entry[] }
  | { scope: 'all_cards'; items: CatalogCard[] }
)

export interface Answer {
  text: string
  groups: ResultGroup[]
}

export interface DayValue {
  day: string
  eur: number
  usd: number
}

export interface Stats extends Summary {
  unique_cards: number
  sets: { code: string; name: string; cards: number }[]
  locations: string[]
  decks: Deck[]
  singles: Summary
}

export interface Status {
  running: boolean
  step: string
  progress: number
  error: string | null
  printings: number
  prices_updated_at: string | null
}

export const CONDITIONS: Record<string, string> = {
  NM: 'Near Mint',
  EX: 'Excellent',
  GD: 'Good',
  LP: 'Light Played',
  PL: 'Played',
  PO: 'Poor',
}
export const FINISHES: Record<Finish, string> = {
  nonfoil: 'Regular',
  foil: 'Foil',
  etched: 'Etched foil',
}
export const LANGS: Record<Lang, string> = { en: 'English', es: 'Spanish' }

export const OUTDATED = 'mtgDB was updated while it was open. Run start.bat again to finish the update.'

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/** Foil shine waits for the image, or it would light up an empty frame. */
export const markLoaded = (event: { currentTarget: HTMLImageElement }) => {
  event.currentTarget.parentElement!.dataset.loaded = ''
}

/** The sharpest version of a card image. */
export const largeOf = (image: string) => image.replace('/normal/', '/large/')

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let response: Response
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    })
  } catch {
    throw new Error('The mtgDB server is not responding. Check that it is still running.')
  }
  if (!response.ok) {
    // The page is newer than the server that is still running behind it.
    const detail = (await response.json().catch(() => null))?.detail
    if (response.status === 405 || detail === 'Not Found') throw new ApiError(response.status, OUTDATED)
    throw new ApiError(response.status,
      typeof detail === 'string' ? detail : `The server returned error ${response.status}`)
  }
  return response.status === 204 ? (undefined as T) : response.json()
}

export const plural = (count: number, word: string) => `${count.toLocaleString()} ${word}${count === 1 ? '' : 's'}`

export function money(value: number | null, currency: Currency): string {
  if (value === null) return 'No price'
  return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(value)
}

export function printingPrice(p: Printing, finish: Finish, currency: Currency): number | null {
  return finish === 'nonfoil' ? p[currency] : p[`${currency}_${finish}`]
}

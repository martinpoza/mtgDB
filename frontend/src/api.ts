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
  commander: number // of its deck
  can_lead: number
  benched: string | null // decks it is an option for, when it is a single
  confirmed: number
  notes: string
  paid: number // euros, for paid_copies together
  paid_copies: number // copies whose price is known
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
  covers: string[] // images of the commander and the most valuable cards
  face: { image: string; name: string; artist: string } | null // the first of them
}

export interface Deck extends Summary {
  id: number
  name: string
  commanders: string[] // oracle ids: one, or two partners
}

/** A card that might go in a deck. */
export interface BenchCard {
  id: number
  oracle_id: string
  name: string
  type_line: string
  image: string | null
  quantity: number
  eur: number | null
  usd: number | null
  singles: number
  here: number // copies already in the deck
  in_decks: { id: number; name: string; copies: number }[]
}

/** A deck as it would be played: the notes say what changes to make it legal. */
export interface PlayableDeck {
  id: number
  name: string
  problem: string | null
  notes: string[]
  image: string | null
  commander: string
  total: number
}

export interface GameState {
  installed: boolean
  state: 'none' | 'starting' | 'ready' | 'failed'
  step: string
  error: string | null
  port: number | null
  token: string | null
  seats: { name: string; image: string | null; commander: string; notes: string[] }[] // yours first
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
  commander?: boolean // only in precons
  eur: number | null
  usd: number | null
}

/** What a card cost on a day. */
export interface DayPrice {
  day: string
  eur: number | null
  eur_foil: number | null
  eur_etched: number | null
  usd: number | null
  usd_foil: number | null
  usd_etched: number | null
}

/** An owned card whose price changed. */
export interface Mover {
  id: number
  card_id: string
  name: string
  set_code: string
  collector_number: string
  image: string | null
  finish: Finish
  quantity: number
  since: string
  price: number
  before: number
  change: number
}

export interface Movers extends Record<Currency, { change: number; rises: Mover[]; falls: Mover[] }> {
  paid: { copies: number; paid: number; worth: number } // euros
  tracked_since: string | null
}

export interface Backup {
  name: string
  kind: 'auto' | 'manual' | 'before-restore' | 'uploaded'
  at: string
  cards: number | null
  decks: number | null
}

export interface Analysis {
  cards: number
  curve: number[] // spells of cost 0, 1, 2… The last one is 7 or more.
  average: number | null
  types: { name: string; cards: number }[]
  colors: { color: string; needs: number; makes: number }[]
  commander: string[]
  candidates: { oracle_id: string; name: string; image: string | null }[]
  formats: { format: string; legal: boolean; unsure: boolean; problems: { text: string; cards: string[] }[] }[]
}

/** A known combo, and which of its cards the deck has. */
export interface Combo {
  id: string
  cards: { oracle_id: string; name: string; image: string | null; here: boolean; owned: number; eur: number | null; usd: number | null }[]
  gives: string[]
  needs: string[]
  before: string
  mana: string
  steps: string[]
  url: string
}

export interface DeckCombos {
  ready: Combo[]
  almost: Combo[] // one card is missing
}

/** A card of a deck to build, and where the owned copies are. */
export interface PlannedCard {
  oracle_id: string
  name: string
  image: string | null
  needed: number
  singles: number
  in_decks: { name: string; copies: number }[]
  eur: number | null
  usd: number | null
}

export interface Wish {
  id: number
  oracle_id: string
  card_id: string | null // null: any edition
  finish: Finish
  quantity: number
  target: number | null // euros
  name: string
  type_line: string
  image: string | null
  set_name: string
  set_code: string
  collector_number: string
  eur: number | null
  usd: number | null
  owned: number
  reached: boolean
}

export type Spare = Entry & { spare: number }

export interface SetProgress {
  code: string
  name: string
  released_at: string
  total: number
  owned: number
  eur: number // to buy the rest
  usd: number
  unpriced_eur: number
  unpriced_usd: number
}

export interface MissingCard {
  card_id: string
  oracle_id: string
  name: string
  set_code: string
  collector_number: string
  finishes: string
  image: string | null
  eur: number | null
  usd: number | null
}

export interface Session {
  local: boolean // on the PC itself
  signed_in: boolean
  password_set: boolean
}

export interface Phone {
  installed: boolean
  running: boolean
  phones: { name: string; online: boolean }[]
  address: string | null
  code: string | null // a picture
  cards: number // in the collection
}

export interface Access {
  password_set: boolean
  devices: { id: number; device: string; created_at: string }[]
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
  note?: string // from the advisor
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

/** Sent when the server no longer knows this device. */
export const SIGNED_OUT = 'signed-out'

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
      headers: body && !(body instanceof Blob) ? { 'Content-Type': 'application/json' } : undefined,
      body: body instanceof Blob ? body : body ? JSON.stringify(body) : undefined,
    })
  } catch {
    throw new Error('The mtgDB server is not responding. Check that it is still running.')
  }
  await check(response, path)
  return response.status === 204 ? (undefined as T) : response.json()
}

async function check(response: Response, path: string) {
  if (!response.ok) {
    if (response.status === 401 && path !== '/session') dispatchEvent(new Event(SIGNED_OUT))
    // The page is newer than the server that is still running behind it.
    const detail = (await response.json().catch(() => null))?.detail
    if (response.status === 405 || detail === 'Not Found') throw new ApiError(response.status, OUTDATED)
    throw new ApiError(response.status,
      typeof detail === 'string' ? detail : `The server returned error ${response.status}`)
  }
}

/** Sends something and gives each line of the answer as it arrives. */
export async function stream<T>(path: string, body: unknown, onLine: (line: T) => void) {
  const response = await fetch(`/api${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }).catch(() => { throw new Error('The mtgDB server is not responding. Check that it is still running.') })
  await check(response, path)
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
  let rest = ''
  for (;;) {
    const { done, value } = await reader.read().catch(() => { throw new Error('The connection was cut. Ask again.') })
    if (done) return
    const lines = (rest + value).split('\n')
    rest = lines.pop()!
    lines.filter(Boolean).forEach((line) => onLine(JSON.parse(line)))
  }
}

export const plural = (count: number, word: string) => `${count.toLocaleString()} ${word}${count === 1 ? '' : 's'}`

export function money(value: number | null, currency: Currency): string {
  if (value === null) return 'No price'
  return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(value)
}

/** Days come as 2026-12-24, and moments as the server's UTC time. */
export const date = (day: string) =>
  new Date(`${day}T00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

export const small = (image: string) => image.replace('/normal/', '/small/')

export function printingPrice(p: Printing, finish: Finish, currency: Currency): number | null {
  return finish === 'nonfoil' ? p[currency] : p[`${currency}_${finish}`]
}

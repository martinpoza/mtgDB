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
  confirmed: number
  notes: string
  name: string
  name_es: string | null
  set_code: string
  set_name: string
  collector_number: string
  rarity: string
  type_line: string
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

export interface NameMatch {
  oracle_id: string
  name: string
  matched: string
  lang: Lang
  type_line: string
  image: string | null
}

export interface Page {
  entries: number
  cards: number
  eur: number
  usd: number
  items: Entry[]
}

export interface Stats {
  cards: number
  unique_cards: number
  eur: number
  usd: number
  unconfirmed: number
  sets: { code: string; name: string; cards: number }[]
  locations: string[]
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
    const detail = (await response.json().catch(() => null))?.detail
    throw new Error(typeof detail === 'string' ? detail : `The server returned error ${response.status}`)
  }
  return response.status === 204 ? (undefined as T) : response.json()
}

export function money(value: number | null, currency: Currency): string {
  if (value === null) return 'No price'
  return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(value)
}

export function printingPrice(p: Printing, finish: Finish, currency: Currency): number | null {
  return finish === 'nonfoil' ? p[currency] : p[`${currency}_${finish}`]
}

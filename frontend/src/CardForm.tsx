import { useEffect, useState, type ReactNode } from 'react'
import {
  api, CONDITIONS, FINISHES, LANGS, markLoaded, money, printingPrice,
  type Currency, type Deck, type Entry, type Finish, type Lang, type Printing,
} from './api'

export interface Draft {
  card_id: string | null // null: edition not known yet
  quantity: number
  finish: Finish
  condition: string
  lang: Lang
  location: string
  deck: string // '' is no deck; a new name creates it
  deck_copies?: number // how many change deck, when not all of them
  notes: string
  paid: string // euros per copy, '' when not known
}

interface Props {
  oracleId: string
  draft: Draft
  onChange: (draft: Draft) => void
  currency: Currency
  locations: string[]
  decks: Deck[]
  entry?: Entry // the entry being edited
  image: string | null // shown until an edition is chosen
  children?: ReactNode // goes under the fields, before the editions
}

/** Fields shared by the add and edit dialogs. */
export function CardForm({ oracleId, draft, onChange, currency, locations, decks, entry, image, children }: Props) {
  const [printings, setPrintings] = useState<Printing[]>([])
  const [filter, setFilter] = useState('')
  const [error, setError] = useState('')
  const [naming, setNaming] = useState(() => !!draft.deck && !decks.some((d) => d.name === draft.deck))

  useEffect(() => {
    let current = true
    setPrintings([])
    setFilter('')
    setError('')
    api<Printing[]>(`/cards/printings?oracle_id=${encodeURIComponent(oracleId)}`)
      .then((rows) => current && setPrintings(rows))
      .catch((e) => current && setError(e.message))
    return () => { current = false }
  }, [oracleId])

  const set = (changes: Partial<Draft>) => onChange({ ...draft, ...changes })
  const chosen = printings.find((p) => p.id === draft.card_id)
  // Without an edition, offer every finish the card was ever printed in.
  const finishes = (Object.keys(FINISHES) as Finish[]).filter((f) =>
    (chosen ? [chosen] : printings).some((p) => p.finishes.split(',').includes(f)))
  const finish = finishes.includes(draft.finish) ? draft.finish : finishes[0]
  const needle = filter.trim().toLowerCase()
  const visible = printings.filter((p) =>
    `${p.set_name} ${p.set_code} ${p.collector_number}`.toLowerCase().includes(needle))

  function choose(p: Printing | null) {
    const available = p?.finishes.split(',') as Finish[] | undefined
    set({
      card_id: p?.id ?? null,
      finish: available && !available.includes(draft.finish) ? available[0] : draft.finish,
    })
  }

  const picture = chosen ? (draft.lang === 'es' && chosen.image_es) || chosen.image : image

  return (
    <div className="card-form">
      <div className={`preview ${finish !== 'nonfoil' ? 'foil' : ''}`}>
        {picture && <img key={picture} src={picture} alt="" onLoad={markLoaded} />}
      </div>
      <div className="card-form-fields">
      <div className="fields">
        <label>Quantity
          <input type="number" min={1} max={9999} required value={draft.quantity || ''}
            onChange={(e) => set({ quantity: e.target.valueAsNumber || 0 })} />
        </label>
        <label>Language
          <select value={draft.lang} onChange={(e) => set({ lang: e.target.value as Lang })}>
            {Object.entries(LANGS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label>Finish
          <select value={finish} disabled={!finishes.length}
            onChange={(e) => set({ finish: e.target.value as Finish })}>
            {(Object.entries(FINISHES) as [Finish, string][]).map(([f, name]) => (
              <option key={f} value={f} disabled={!finishes.includes(f)}>
                {name}{chosen && !finishes.includes(f) && ' (not in this edition)'}
              </option>
            ))}
          </select>
        </label>
        <label>Condition
          <select value={draft.condition} onChange={(e) => set({ condition: e.target.value })}>
            {Object.entries(CONDITIONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label className="wide">{entry ? 'Deck' : 'Does it belong to a deck?'}
          <select value={naming ? 'new' : draft.deck && `deck:${draft.deck}`}
            onChange={(e) => {
              setNaming(e.target.value === 'new')
              set({ deck: e.target.value.startsWith('deck:') ? e.target.value.slice(5) : '', deck_copies: undefined })
            }}>
            <option value="">{entry ? 'Single, not in a deck' : 'No, it is a single'}</option>
            {decks.map((d) => <option key={d.id} value={`deck:${d.name}`}>{d.name}</option>)}
            <option value="new">Create a new deck…</option>
          </select>
        </label>
        {naming && (
          <label className="wide">Name of the new deck
            <input autoFocus required maxLength={100} pattern=".*\S.*" title="Write a name" value={draft.deck}
              onChange={(e) => set({ deck: e.target.value })} />
          </label>
        )}
        {entry && draft.quantity > 1 && draft.deck.trim() !== (entry.deck ?? '') && (
          <label className="wide">{draft.deck || naming ? 'Copies that go in it' : 'Copies to take out'}
            <input type="number" min={1} max={draft.quantity} required
              value={draft.deck_copies === undefined ? draft.quantity : draft.deck_copies || ''}
              onChange={(e) => set({ deck_copies: e.target.valueAsNumber || 0 })} />
          </label>
        )}
        <label className="wide">Location
          <input list="locations" maxLength={100} placeholder="Box or binder" value={draft.location}
            onChange={(e) => set({ location: e.target.value })} />
          <datalist id="locations">{locations.map((l) => <option key={l} value={l} />)}</datalist>
        </label>
        <label className="wide">Paid per copy, in €
          <input type="number" inputMode="decimal" min={0} max={1_000_000} step="any" placeholder="If you remember"
            value={draft.paid} onChange={(e) => set({ paid: e.target.value })} />
        </label>
        <label className="wide">Notes
          <input maxLength={2000} value={draft.notes} onChange={(e) => set({ notes: e.target.value })} />
        </label>
      </div>
      {children}
      </div>

      <fieldset className="editions">
        <legend>Edition</legend>
        {error && <p className="error" role="alert">{error}</p>}
        {printings.length > 8 && (
          <input type="search" aria-label="Filter editions" placeholder="Filter by set name, code or number"
            value={filter} onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()} />
        )}
        <label className="edition unsure">
          <input type="radio" name="edition" checked={!draft.card_id} onChange={() => choose(null)} />
          <span>Not sure yet<small>Uses a recent edition as a guess and marks the card to check</small></span>
        </label>
        <div className="edition-list">
          {visible.map((p) => (
            <label key={p.id} className="edition">
              <input type="radio" name="edition" checked={draft.card_id === p.id} onChange={() => choose(p)} />
              <span className="edition-art">{p.image && <img src={(draft.lang === 'es' && p.image_es) || p.image} alt="" loading="lazy" />}</span>
              <span>{p.set_name}
                <small>{p.set_code.toUpperCase()} #{p.collector_number}, {p.released_at.slice(0, 4)}
                  {!p.finishes.split(',').includes(draft.finish) && `, ${FINISHES[p.finishes.split(',')[0] as Finish].toLowerCase()} only`}</small>
              </span>
              <span className="price">
                {money(printingPrice(p, p.finishes.split(',').includes(draft.finish)
                  ? draft.finish : p.finishes.split(',')[0] as Finish, currency), currency)}
              </span>
            </label>
          ))}
        </div>
      </fieldset>
    </div>
  )
}

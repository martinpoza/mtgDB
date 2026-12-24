import { useEffect, useState, type FormEvent } from 'react'
import {
  api, FINISHES, money, plural, printingPrice,
  type Currency, type Edition, type Entry, type Finish, type Printing,
} from './api'
import { Dialog } from './Dialog'

interface Preview {
  found: { entry: Entry; versions: Printing[] }[]
  missing: Entry[]
}

/** The card keeps its finish if the version exists in it. */
const finishIn = (version: Printing, finish: Finish) => {
  const available = version.finishes.split(',') as Finish[]
  return available.includes(finish) ? finish : available.includes('nonfoil') ? 'nonfoil' : available[0]
}

/** Changes every card of a list to its version in one set. */
export function EditionsDialog({ filters, cards, list, filtered, currency, onChanged, onClose }: {
  filters: string
  cards: number
  list: string
  filtered: boolean
  currency: Currency
  onChanged: (message: string) => void
  onClose: () => void
}) {
  const [sets, setSets] = useState<Edition[] | null>(null)
  const [search, setSearch] = useState('')
  const [chosen, setChosen] = useState<Edition | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [versions, setVersions] = useState<Record<number, string>>({}) // by entry; '' leaves it as it is
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    api<Edition[]>(`/editions?${filters}`).then(setSets).catch((e) => setError(e.message))
  }, [filters])

  async function choose(set: Edition) {
    setChosen(set)
    setPreview(null)
    setError('')
    try {
      const result = await api<Preview>(`/editions/${encodeURIComponent(set.code)}?${filters}`)
      setVersions(Object.fromEntries(result.found.map((f) => [f.entry.id, f.versions[0].id])))
      setPreview(result)
    } catch (e) {
      setError((e as Error).message)
      setChosen(null)
    }
  }

  const changes = preview?.found.filter(({ entry }) =>
    versions[entry.id] && !(entry.confirmed && versions[entry.id] === entry.card_id)) ?? []
  const total = changes.reduce((sum, { entry }) => sum + entry.quantity, 0)

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!changes.length) return
    setSaving(true)
    setError('')
    try {
      await api('/editions', 'POST', {
        items: changes.map(({ entry }) => ({ id: entry.id, card_id: versions[entry.id] })),
      })
      onChanged(`Changed ${plural(total, 'card')} to ${chosen!.name}.`)
    } catch (e) {
      setError((e as Error).message)
      setSaving(false)
    }
  }

  const words = search.toLowerCase().split(/\s+/)
  const visible = sets?.filter((s) => words.every((w) => `${s.name} ${s.code}`.toLowerCase().includes(w)))

  return (
    <Dialog title="Change editions" onClose={onClose}>
      <form onSubmit={save}>
        {!chosen ? (
          <>
            <p>Choose a set for the {plural(cards, 'card')} {filtered ? 'that match your filters in' : 'in'} {list}.
              You can check the result before it is saved.</p>
            <label>Set name or code
              <input type="search" data-autofocus value={search} onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()} />
            </label>
            {!sets && !error && <p role="status">Looking for sets…</p>}
            {visible?.length === 0 && <p>None of these cards are in a set with that name.</p>}
            <ul className="set-list">
              {visible?.map((s) => (
                <li key={s.code}><button type="button" onClick={() => choose(s)}>
                  <span>{s.name}<small>{s.code.toUpperCase()}, {s.released_at.slice(0, 4)}</small></span>
                  <span className="price">{s.cards === cards ? (cards === 1 ? '1 card' : `All ${cards.toLocaleString()} cards`)
                    : `${s.cards.toLocaleString()} of ${plural(cards, 'card')}`}</span>
                </button></li>
              ))}
            </ul>
          </>
        ) : !preview ? <p role="status">Looking for the cards…</p> : (
          <>
            <p>These cards change to {chosen.name}. Untick the ones you want to leave as they are.</p>
            <ul className="review">
              {preview.found.map(({ entry, versions: options }) => {
                const version = options.find((v) => v.id === versions[entry.id])
                const shown = version ?? options[0]
                const finish = finishIn(shown, entry.finish)
                const same = entry.confirmed && shown.id === entry.card_id
                return (
                  <li key={entry.id}>
                    <label className="check">
                      <input type="checkbox" checked={!!version}
                        onChange={(e) => setVersions({ ...versions, [entry.id]: e.target.checked ? options[0].id : '' })} />
                      {shown.image && (
                        <img src={((entry.lang === 'es' && shown.image_es) || shown.image).replace('/normal/', '/small/')}
                          alt="" loading="lazy" />
                      )}
                      <span>{entry.quantity > 1 && `${entry.quantity} × `}{entry.name}
                        <small>{same ? 'Already this edition' : `Now ${entry.confirmed
                          ? `${entry.set_code.toUpperCase()} ${entry.collector_number}` : 'without a confirmed edition'}`}</small>
                        {finish !== entry.finish && (
                          <small className="note">{FINISHES[entry.finish]} does not exist here: becomes {FINISHES[finish].toLowerCase()}</small>
                        )}
                      </span>
                    </label>
                    {options.length > 1 && (
                      <select aria-label={`Version of ${entry.name}`} disabled={!version} value={shown.id}
                        onChange={(e) => setVersions({ ...versions, [entry.id]: e.target.value })}>
                        {options.map((v) => <option key={v.id} value={v.id}>Number {v.collector_number}</option>)}
                      </select>
                    )}
                    <b className="price">{money(printingPrice(shown, finish, currency), currency)}</b>
                  </li>
                )
              })}
            </ul>
            {preview.missing.length > 0 && (
              <div className="problems">
                <p>Not in this set, so {preview.missing.length === 1 ? 'this card does' : 'these cards do'} not change:</p>
                <ul>{preview.missing.map((e) => <li key={e.id}>{e.quantity > 1 && `${e.quantity} × `}{e.name}</li>)}</ul>
              </div>
            )}
          </>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        {chosen && preview && (
          <footer>
            <button type="button" onClick={() => { setChosen(null); setPreview(null); setError('') }}>Choose another set</button>
            <button className="primary" disabled={saving || !changes.length}>
              {changes.length ? `Change ${plural(total, 'card')}` : 'Nothing to change'}
            </button>
          </footer>
        )}
      </form>
    </Dialog>
  )
}

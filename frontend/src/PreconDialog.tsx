import { useEffect, useState, type FormEvent } from 'react'
import { api, LANGS, money, plural, type Currency, type Deck, type Lang, type ListedCard, type Precon } from './api'
import { Dialog } from './Dialog'
import { Problems, ReviewList } from './ReviewList'

/** A second copy of the same precon needs another name. */
function freeName(name: string, decks: Deck[]) {
  const taken = (n: string) => decks.some((d) => d.name.toLowerCase() === n.toLowerCase())
  let free = name
  for (let i = 2; taken(free); i++) free = `${name} (${i})`
  return free
}

/** Finds an official deck and adds it with all its cards. */
export function PreconDialog({ decks, currency, onAdded, onClose }: {
  decks: Deck[]
  currency: Currency
  onAdded: (message: string, deck: number) => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<{ total: number; items: Precon[] } | null>(null)
  const [chosen, setChosen] = useState<Precon | null>(null)
  const [rows, setRows] = useState<ListedCard[] | null>(null)
  const [name, setName] = useState('')
  const [lang, setLang] = useState<Lang>('en')
  const [useSingles, setUseSingles] = useState(false)
  const [paid, setPaid] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let current = true
    const timer = setTimeout(() => {
      api<{ total: number; items: Precon[] }>(`/precons?q=${encodeURIComponent(query)}`)
        .then((f) => { if (current) { setFound(f); setError('') } })
        .catch((e) => current && setError(e.message))
    }, 150)
    return () => { current = false; clearTimeout(timer) }
  }, [query])

  async function choose(precon: Precon) {
    setChosen(precon)
    setError('')
    try {
      const deck = await api<{ name: string; items: ListedCard[] }>(`/precons/${encodeURIComponent(precon.file)}`)
      setName(freeName(precon.name, decks))
      setRows(deck.items)
    } catch (e) {
      setError((e as Error).message)
      setChosen(null)
    }
  }

  const items = rows?.filter((r) => !r.problem) ?? []
  const total = items.reduce((sum, r) => sum + r.quantity, 0)
  const value = items.reduce((sum, r) => sum + r.quantity * (r[currency] ?? 0), 0)
  const haveSingles = items.some((r) => r.singles)

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!items.length) return
    setSaving(true)
    setError('')
    try {
      const { deck_id } = await api<{ deck_id: number }>('/import', 'POST', {
        items: items.map((r) => ({ ...r, lang })), new_deck: name, paid: paid === '' ? null : Number(paid),
        commander: items.filter((r) => r.commander).map((r) => r.oracle_id).slice(0, 2), use_singles: haveSingles && useSingles,
      })
      onAdded(`${name.trim()} is in your collection, with ${plural(total, 'card')}.`, deck_id)
    } catch (e) {
      setError((e as Error).message)
      setSaving(false)
    }
  }

  return (
    <Dialog title="Add a precon" onClose={onClose}>
      <form onSubmit={save}>
        {!chosen ? (
          <>
            <label>Name of the deck, its set or its year
              <input type="search" data-autofocus placeholder="Necron Dynasties, Warhammer, Commander 2017…" value={query}
                onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()} />
            </label>
            {!found && !error && <p role="status">Looking for decks…</p>}
            {found?.total === 0 && <p>No precon matches that. Try part of its name, or the name of the set.</p>}
            <ul className="set-list">
              {found?.items.map((p) => (
                <li key={p.file}><button type="button" onClick={() => choose(p)}>
                  <span>{p.name}<small>{p.set_name}</small></span>
                  <span className="price">{p.type}, {p.released_at.slice(0, 4)}</span>
                </button></li>
              ))}
            </ul>
            {found && found.total > found.items.length && (
              <p>{(found.total - found.items.length).toLocaleString()} more. Type more of the name to find yours.</p>
            )}
          </>
        ) : !rows ? <p role="status">Getting the cards of {chosen.name}…</p> : (
          <>
            <p className="found">{chosen.set_name}, {chosen.released_at.slice(0, 4)}
              <strong>{plural(total, 'card')}, {money(value, currency)}</strong></p>
            <div className="fields">
              <label className="wide">Name in your collection
                <input required maxLength={100} pattern=".*\S.*" title="Write a name" value={name}
                  onChange={(e) => setName(e.target.value)} />
              </label>
              <label className="wide">Language of the cards
                <select value={lang} onChange={(e) => setLang(e.target.value as Lang)}>
                  {Object.entries(LANGS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </label>
            </div>
            {haveSingles && (
              <label className="check">
                <input type="checkbox" checked={useSingles} onChange={(e) => setUseSingles(e.target.checked)} />
                <span>I already added some of these cards
                  <small>Moves them from your singles into the deck, instead of adding them again</small></span>
              </label>
            )}
            <label>Paid for all of them, in €
              <input type="number" inputMode="decimal" min={0} max={1_000_000} step="any" placeholder="Optional" value={paid}
                onChange={(e) => setPaid(e.target.value)} />
              <small>Shared among the cards you add now, following what each is worth</small>
            </label>
            <Problems rows={rows.filter((r) => r.problem)} hint="" />
            <ReviewList rows={rows} showSingles={haveSingles} onChange={setRows} />
          </>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        {rows && (
          <footer>
            <button type="button" onClick={() => { setChosen(null); setRows(null); setError('') }}>Choose another</button>
            <button className="primary" disabled={saving || !items.length}>Add {plural(total, 'card')}</button>
          </footer>
        )}
      </form>
    </Dialog>
  )
}

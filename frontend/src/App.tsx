import { useCallback, useEffect, useRef, useState } from 'react'
import { AddDialog } from './AddDialog'
import {
  api, CONDITIONS, FINISHES, money,
  type Currency, type Entry, type Page, type Stats, type Status,
} from './api'
import { EditDialog } from './EditDialog'

const NO_FILTERS = { q: '', color: '', rarity: '', set_code: '', location: '', unconfirmed: false }
const PAGE_SIZE = 60

export function App() {
  const [filters, setFilters] = useState(NO_FILTERS)
  const [sort, setSort] = useState('added')
  const [currency, setCurrency] = useState<Currency>(
    () => (localStorage.getItem('currency') === 'usd' ? 'usd' : 'eur'))
  const [page, setPage] = useState<Page | null>(null)
  const [stats, setStats] = useState<Stats | null>(null)
  const [status, setStatus] = useState<Status | null>(null)
  const [version, setVersion] = useState(0) // bumped to reload the collection
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<Entry | null>(null)
  const [error, setError] = useState('')
  const reload = useCallback(() => setVersion((v) => v + 1), [])

  const query = useCallback((offset: number) => {
    const params = new URLSearchParams({
      sort: sort === 'price' && currency === 'usd' ? 'price_usd' : sort,
      limit: String(PAGE_SIZE),
      offset: String(offset),
    })
    for (const [key, value] of Object.entries(filters)) if (value) params.set(key, String(value))
    return `/collection?${params}`
  }, [filters, sort, currency])
  const latest = useRef(query)
  latest.current = query

  useEffect(() => {
    let current = true
    const timer = setTimeout(() => {
      api<Page>(query(0))
        .then((p) => { if (current) { setPage(p); setError('') } })
        .catch((e) => current && setError(e.message))
    }, 120)
    return () => { current = false; clearTimeout(timer) }
  }, [query, version])

  useEffect(() => {
    api<Stats>('/collection/stats').then(setStats).catch((e) => setError(e.message))
  }, [version])

  // Follow the card data update while it runs, then show the new prices.
  const running = status?.running
  useEffect(() => {
    const check = () => api<Status>('/status').then(setStatus).catch((e) => setError(e.message))
    if (running === undefined) check()
    if (!running) return
    const timer = setInterval(check, 1000)
    return () => { clearInterval(timer); reload() }
  }, [running, reload])

  async function updatePrices() {
    try {
      setStatus({ ...status!, ...(await api<Status>('/catalog/update', 'POST')) })
    } catch (e) {
      setError((e as Error).message)
    }
  }

  async function loadMore() {
    try {
      const next = await api<Page>(query(page!.items.length))
      // Ignore the answer if the filters changed while waiting.
      if (latest.current === query) setPage({ ...next, items: [...page!.items, ...next.items] })
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const filter = (changes: Partial<typeof NO_FILTERS>) => setFilters({ ...filters, ...changes })
  const filtered = Object.values(filters).some(Boolean)
  const ready = !!status?.printings

  return (
    <>
      <header className="top">
        <h1>mtgDB</h1>
        {stats && (
          <dl>
            <div><dt>Cards</dt><dd>{stats.cards.toLocaleString()}</dd></div>
            <div><dt>Different</dt><dd>{stats.unique_cards.toLocaleString()}</dd></div>
            <div><dt>Value</dt><dd>{money(stats[currency], currency)}</dd></div>
          </dl>
        )}
        <select aria-label="Currency" value={currency} onChange={(e) => {
          localStorage.setItem('currency', e.target.value)
          setCurrency(e.target.value as Currency)
        }}>
          <option value="eur">EUR</option>
          <option value="usd">USD</option>
        </select>
        <button className="primary" disabled={!ready} onClick={() => setAdding(true)}>Add cards</button>
      </header>

      {status?.running && (
        <div className="notice" role="status">
          <span>{status.step}{status.step.startsWith('Download') && ` (${Math.round(status.progress * 100)}%)`}…
            {!ready && ' The first time takes a few minutes. You can add cards when it finishes.'}</span>
          <progress value={status.step.startsWith('Download') ? status.progress : undefined} />
        </div>
      )}
      {status?.error && !status.running && (
        <p className="notice error" role="alert">
          The card data could not be updated ({status.error}).{' '}
          <button onClick={() => api<Status>(`/catalog/update?kind=${ready ? 'prices' : 'full'}`, 'POST')
            .then((s) => setStatus({ ...status, ...s })).catch((e) => setError(e.message))}>Try again</button>
        </p>
      )}
      {error && <p className="notice error" role="alert">{error}</p>}

      <main>
        <search className="filters">
          <input type="search" aria-label="Search your collection" placeholder="Search your cards by name, type or note"
            value={filters.q} onChange={(e) => filter({ q: e.target.value })} />
          <select aria-label="Color" value={filters.color} onChange={(e) => filter({ color: e.target.value })}>
            <option value="">Any color</option>
            <option value="W">White</option><option value="U">Blue</option><option value="B">Black</option>
            <option value="R">Red</option><option value="G">Green</option>
            <option value="M">Multicolor</option><option value="C">Colorless</option>
          </select>
          <select aria-label="Rarity" value={filters.rarity} onChange={(e) => filter({ rarity: e.target.value })}>
            <option value="">Any rarity</option>
            <option value="common">Common</option><option value="uncommon">Uncommon</option>
            <option value="rare">Rare</option><option value="mythic">Mythic</option>
            <option value="special">Special</option><option value="bonus">Bonus</option>
          </select>
          <select aria-label="Set" value={filters.set_code} onChange={(e) => filter({ set_code: e.target.value })}>
            <option value="">Any set</option>
            {stats?.sets.map((s) => <option key={s.code} value={s.code}>{s.name} ({s.cards})</option>)}
          </select>
          <select aria-label="Location" value={filters.location} onChange={(e) => filter({ location: e.target.value })}>
            <option value="">Any location</option>
            {stats?.locations.map((l) => <option key={l}>{l}</option>)}
          </select>
          <select aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="added">Last added</option><option value="name">Name</option>
            <option value="price">Highest price</option><option value="set">Newest set</option>
            <option value="quantity">Most copies</option>
          </select>
          <label className="check">
            <input type="checkbox" checked={filters.unconfirmed}
              onChange={(e) => filter({ unconfirmed: e.target.checked })} />
            Edition to check{stats ? ` (${stats.unconfirmed})` : ''}
          </label>
        </search>

        {page && filtered && page.entries > 0 && (
          <p className="summary">{page.cards.toLocaleString()} matching cards, worth {money(page[currency], currency)}</p>
        )}
        {page?.entries === 0 && (filtered ? (
          <p className="empty">None of your cards match.{' '}
            <button onClick={() => setFilters(NO_FILTERS)}>Clear filters</button></p>
        ) : (
          <p className="empty">Your collection is empty. {ready && 'Choose “Add cards” to start.'}</p>
        ))}

        <ul className="grid">
          {page?.items.map((entry) => (
            <li key={entry.id}>
              <button className="card" onClick={() => setEditing(entry)}>
                <span className="art">
                  {entry.image ? <img src={entry.image} alt="" loading="lazy" /> : <span>{entry.name}</span>}
                  {entry.quantity > 1 && <b>×{entry.quantity}</b>}
                </span>
                <strong>{(entry.lang === 'es' && entry.name_es) || entry.name}</strong>
                <span className="line">
                  <span>{entry.confirmed ? `${entry.set_code.toUpperCase()} #${entry.collector_number}` : 'Edition to check'}</span>
                  <span className="price">{!entry.confirmed && entry[currency] !== null && '~'}{money(entry[currency], currency)}</span>
                </span>
                <small>{[
                  CONDITIONS[entry.condition], entry.finish !== 'nonfoil' && FINISHES[entry.finish], entry.location,
                ].filter(Boolean).join(', ')}</small>
              </button>
            </li>
          ))}
        </ul>
        {page && page.items.length < page.entries && (
          <button className="more" onClick={loadMore}>Show more ({page.entries - page.items.length} left)</button>
        )}
      </main>

      <footer className="bottom">
        <span>{status?.prices_updated_at
          ? `Prices from Scryfall, updated ${new Date(status.prices_updated_at).toLocaleString()}` : ''}</span>
        <button disabled={!ready || running} onClick={updatePrices}>Update prices</button>
        <a href="/api/collection/export.csv" download>Export to CSV</a>
      </footer>

      {adding && <AddDialog currency={currency} locations={stats?.locations ?? []}
        onAdded={reload} onClose={() => setAdding(false)} />}
      {editing && <EditDialog key={editing.id} entry={editing} currency={currency}
        locations={stats?.locations ?? []} onClose={() => setEditing(null)}
        onSaved={() => { setEditing(null); reload() }} />}
    </>
  )
}

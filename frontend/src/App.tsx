import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react'
import { AddDialog } from './AddDialog'
import {
  api, CONDITIONS, FINISHES, markLoaded, money,
  type CatalogCard, type Currency, type DayValue, type Entry, type Finish, type Page,
  type Stats, type Status,
} from './api'
import { Ask } from './Ask'
import { Decks } from './Decks'
import { EditDialog } from './EditDialog'
import { Galaxy } from './Galaxy'
import { Hero } from './Hero'
import { ManaFilter } from './ManaFilter'

const NO_FILTERS = { q: '', color: '', rarity: '', set_code: '', location: '', deck: '', unconfirmed: false }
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
  const [history, setHistory] = useState<DayValue[]>([])
  const [adding, setAdding] = useState<true | CatalogCard | null>(null)
  const [asking, setAsking] = useState(false)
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
    api<DayValue[]>('/collection/history').then(setHistory).catch((e) => setError(e.message))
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
      if (latest.current === query) setPage({ ...next, featured: page!.featured, items: [...page!.items, ...next.items] })
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const filter = (changes: Partial<typeof NO_FILTERS>) => setFilters({ ...filters, ...changes })
  const filtered = Object.values(filters).some(Boolean)
  const ready = !!status?.printings
  const decks = stats?.decks ?? []
  const deck = decks.find((d) => String(d.id) === filters.deck)

  const mood = editing ? editing.colors : 'CM'.includes(filters.color) ? '' : filters.color
  const downloading = !!status?.step.startsWith('Download')

  // Lets the shine on foil cards follow the pointer.
  function shine(event: PointerEvent<HTMLElement>) {
    const foil = (event.target as HTMLElement).closest<HTMLElement>('.foil')
    if (!foil) return
    const box = foil.getBoundingClientRect()
    foil.style.setProperty('--x', `${((event.clientX - box.left) / box.width) * 100}%`)
    foil.style.setProperty('--y', `${((event.clientY - box.top) / box.height) * 100}%`)
  }

  return (
    <div className={asking ? 'app with-panel' : 'app'} onPointerMove={shine}>
      <Galaxy counts={stats?.colors} focus={mood} panel={asking} />
      <header className="top">
        <strong className="logo">mtgDB</strong>
        <input type="search" aria-label="Search your collection" placeholder="Search your cards by name, type, deck or note"
          value={filters.q} onChange={(e) => filter({ q: e.target.value })} />
        <div className="switch" role="group" aria-label="Currency">
          {(['eur', 'usd'] as const).map((c) => (
            <button key={c} aria-pressed={currency === c} aria-label={c === 'eur' ? 'Euros' : 'Dollars'}
              onClick={() => { localStorage.setItem('currency', c); setCurrency(c) }}>{c === 'eur' ? '€' : '$'}</button>
          ))}
        </div>
        <button aria-expanded={asking} disabled={!ready} onClick={() => setAsking(!asking)}>Ask for cards</button>
        <button className="primary" disabled={!ready} onClick={() => setAdding(true)}>Add cards</button>
      </header>

      <main>
        <Hero page={page} stats={stats} history={history} filtered={filtered} deck={deck?.name} currency={currency}
          onOpen={setEditing} onClear={() => setFilters(NO_FILTERS)} />

        {status?.running && (
          <div className="notice" role="status">
            <span>{status.step}{downloading && ` (${Math.round(status.progress * 100)}%)`}…
              {!ready && ' The first time takes a few minutes. You can add cards when it finishes.'}</span>
            <progress value={downloading ? status.progress : undefined} />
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

        {decks.length > 0 && (
          <Decks decks={decks} loose={stats!.cards - decks.reduce((sum, d) => sum + d.cards, 0)} currency={currency}
            value={filters.deck} onChange={(deck) => filter({ deck })} onChanged={reload} />
        )}

        <search className="filters">
          <ManaFilter counts={stats?.colors} value={filters.color} onChange={(color) => filter({ color })} />
          <div className="selects">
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
            <button aria-pressed={filters.unconfirmed} onClick={() => filter({ unconfirmed: !filters.unconfirmed })}>
              Edition to check{stats ? ` (${stats.unconfirmed})` : ''}
            </button>
          </div>
          <select aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="added">Last added</option><option value="name">Name</option>
            <option value="price">Highest price</option><option value="set">Newest set</option>
            <option value="quantity">Most copies</option>
          </select>
        </search>

        {page?.entries === 0 && (
          <p className="empty">{filtered ? 'None of your cards match these filters.'
            : `Your collection is empty.${ready ? ' Choose “Add cards” to start.' : ''}`}</p>
        )}

        <ul className="grid">
          {page?.items.map((entry) => (
            <li key={entry.id}>
              <button className="card" onClick={() => setEditing(entry)}>
                <span className={`art ${entry.finish !== 'nonfoil' ? 'foil' : ''}`}>
                  {entry.image ? <img src={entry.image} alt="" loading="lazy" onLoad={markLoaded} /> : entry.name}
                </span>
                <span className="line">
                  <strong>{(entry.lang === 'es' && entry.name_es) || entry.name}</strong>
                  {entry.quantity > 1 && <b>×{entry.quantity}</b>}
                </span>
                <span className="line">
                  <span className={entry.confirmed ? '' : 'to-check'}>
                    {entry.confirmed ? `${entry.set_code.toUpperCase()} ${entry.collector_number}` : 'Edition to check'}
                  </span>
                  <span className="price">{!entry.confirmed && entry[currency] !== null && '~'}{money(entry[currency], currency)}</span>
                </span>
                {decks.length > 0 && (
                  <small className={entry.deck ? 'deck-name' : ''}>{entry.deck ? `In ${entry.deck}` : 'Not in a deck'}</small>
                )}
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

        <footer className="bottom">
          <span>{status?.prices_updated_at
            ? `Prices from Scryfall, updated ${new Date(status.prices_updated_at).toLocaleString()}` : ''}</span>
          <button disabled={!ready || running} onClick={updatePrices}>Update prices</button>
          <a href="/api/collection/export.csv" download>Export to CSV</a>
        </footer>
      </main>

      <Ask open={asking} currency={currency} onOpen={setEditing} onAdd={setAdding}
        onClose={() => setAsking(false)} />

      {adding && <AddDialog currency={currency} locations={stats?.locations ?? []} decks={decks}
        initial={adding === true ? undefined : {
          card: { ...adding, matched: adding.name, lang: 'en' },
          draft: {
            card_id: adding.card_id,
            finish: (adding.finishes.includes('nonfoil') ? 'nonfoil' : adding.finishes.split(',')[0]) as Finish,
          },
        }}
        onAdded={reload} onClose={() => setAdding(null)} />}
      {editing && <EditDialog key={editing.id} entry={editing} currency={currency}
        locations={stats?.locations ?? []} decks={decks} onClose={() => setEditing(null)}
        onSaved={() => { setEditing(null); reload() }} />}
    </div>
  )
}

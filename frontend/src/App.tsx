import { lazy, Suspense, useCallback, useEffect, useRef, useState, type PointerEvent } from 'react'
import { AddDialog } from './AddDialog'
import {
  api, CONDITIONS, FINISHES, markLoaded, money, OUTDATED, plural,
  type Currency, type DayValue, type Entry, type Finish, type NameMatch, type Page,
  type Stats, type Status, type Wish,
} from './api'
import { Advisor } from './Advisor'
import { Ask } from './Ask'
import type { Draft } from './CardForm'
import { Collections, type Opened, type View } from './Collections'
import { EditionsDialog } from './EditionsDialog'
import { EditDialog } from './EditDialog'
import { Extras } from './Extras'
import { flyHome, flyOut, notePress } from './fly'
import { Galaxy } from './Galaxy'
import { Hero } from './Hero'
import { Holder } from './Holder'
import { ImportDialog } from './ImportDialog'
import { ManaFilter } from './ManaFilter'
import { MoveMenu } from './MoveMenu'
import { PhoneDialog } from './PhonePanel'
import { Play } from './Play'
import { PreconDialog } from './PreconDialog'
import { ScanDialog } from './ScanDialog'
import { SelectionBar, type Action, type Picked } from './SelectionBar'
import { Showcase } from './Showcase'
import { slide } from './sound'
import { Wallpaper } from './Wallpaper'
import { fulfil } from './WishlistPanel'
import { colorsOf, World } from './World'

// Their 3D code is only downloaded when they are opened.
const Museum = lazy(() => import('./Museum'))
const CardGalaxy = lazy(() => import('./CardGalaxy'))

const NO_FILTERS = { q: '', color: '', rarity: '', set_code: '', location: '', unconfirmed: false }
const PAGE_SIZE = 60
const MAX_PAGE = 200 // the server gives no more at once
const ON_PC = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)

export function App() {
  const [filters, setFilters] = useState(NO_FILTERS)
  const [opened, setOpened] = useState<Opened>(null)
  const [featured, setFeatured] = useState<Entry | null>(null)
  const [sort, setSort] = useState('added')
  const [currency, setCurrency] = useState<Currency>(
    () => (localStorage.getItem('currency') === 'usd' ? 'usd' : 'eur'))
  const [page, setPage] = useState<Page | null>(null)
  const [stats, setStats] = useState<Stats | null>(null)
  const [status, setStatus] = useState<Status | null>(null)
  const [version, setVersion] = useState(0) // bumped to reload the collection
  const [history, setHistory] = useState<DayValue[]>([])
  const [adding, setAdding] = useState<{ card?: NameMatch; draft: Partial<Draft>; wish?: Wish } | null>(null)
  const [importing, setImporting] = useState<string | null>(null) // name of the deck, '' for singles
  const [changingEditions, setChangingEditions] = useState(false)
  // Name of the deck, '' for singles. The code for phones opens the scanner with ?scan=
  const [scanning, setScanning] = useState<string | null>(() => new URLSearchParams(location.search).get('scan'))
  const [withPhone, setWithPhone] = useState<string | null>(null) // the same, on the phone
  const [addingPrecon, setAddingPrecon] = useState(false)
  const [selecting, setSelecting] = useState<Action | null>(null)
  const [picked, setPicked] = useState<Picked>(new Map())
  const [message, setMessage] = useState('')
  const [asking, setAsking] = useState(false)
  const [advised, setAdvised] = useState<number | null>(null) // the deck; 0 is all the cards
  const [advising, setAdvising] = useState(false)
  const [holding, setHolding] = useState<Entry | null>(null)
  const [editing, setEditing] = useState<Entry | null>(null)
  const [showing, setShowing] = useState<{ deck: string | null; name: string } | null>(null)
  const [view, setView] = useState<View | null>(() => (location.hash === '#wallpaper' ? 'wallpaper' : null))
  const [playing, setPlaying] = useState<{ deck: number | null } | null>(null) // the deck to start with
  const [around, setAround] = useState<Entry[] | null>(null) // the cards next to the held one, when not from the list
  const [error, setError] = useState('')
  const reload = useCallback(() => setVersion((v) => v + 1), [])

  /** The cards of the open list that match the filters. */
  const listed = useCallback(() => {
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(filters)) if (value) params.set(key, String(value))
    if (opened && opened !== 'all') params.set('deck', opened)
    return params
  }, [filters, opened])

  const query = useCallback((offset: number, limit = PAGE_SIZE) => {
    const params = listed()
    params.set('sort', sort === 'price' && currency === 'usd' ? 'price_usd' : sort)
    params.set('limit', String(limit))
    params.set('offset', String(offset))
    return `/collection?${params}`
  }, [listed, sort, currency])
  const latest = useRef(query)
  latest.current = query
  const loaded = useRef({ query, count: 0 })

  useEffect(() => {
    if (!opened) return
    let current = true
    // After a change to the same list, bring back as many cards as there were.
    const count = loaded.current.query === query ? loaded.current.count : 0
    const timer = setTimeout(() => {
      api<Page>(query(0, Math.min(Math.max(count, PAGE_SIZE), MAX_PAGE)))
        .then((p) => {
          if (!current) return
          loaded.current = { query, count: p.items.length }
          setPage(p)
          setError('')
        })
        .catch((e) => current && setError(e.message))
    }, 120)
    return () => { current = false; clearTimeout(timer) }
  }, [query, version, opened])

  useEffect(() => {
    api<Stats>('/collection/stats').then((s) => {
      if (!s.singles) throw new Error(OUTDATED) // an older server is still running
      setStats(s)
    }).catch((e) => setError(e.message))
    api<Page>('/collection?limit=1').then((p) => setFeatured(p.featured)).catch((e) => setError(e.message))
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
      if (latest.current === query) {
        const items = [...page!.items, ...next.items]
        loaded.current = { query, count: items.length }
        setPage({ ...next, items })
      }
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const filter = (changes: Partial<typeof NO_FILTERS>) => setFilters({ ...filters, ...changes })
  const filtered = Object.values(filters).some(Boolean)
  const ready = !!status?.printings
  const decks = stats?.decks ?? []
  const shown = opened === '0' ? stats?.singles : decks.find((d) => String(d.id) === opened) ?? stats

  const listName = opened === 'all' ? 'your collection' : opened === '0' ? 'your singles'
    : decks.find((d) => String(d.id) === opened)?.name ?? ''

  function hold(entry: Entry) {
    slide()
    flyOut(() => { setAround(null); setHolding(entry) })
  }
  /** From the museum or the galaxy, which may be older than the last changes. */
  async function holdFrom(entry: Entry, list: Entry[]) {
    const now = await api<Entry[]>('/collection/cards').then((cards) => new Map(cards.map((c) => [c.id, c])), () => null)
    const fresh = now ? now.get(entry.id) : entry
    if (!fresh) return
    slide()
    setAround(now ? list.flatMap((c) => now.get(c.id) ?? []) : list)
    setHolding(fresh)
  }
  const putBack = () => flyHome(() => { setHolding(null); setEditing(null) })

  function select(action: Action | null) {
    setSelecting(action)
    setPicked(new Map())
  }

  /** Copies 0 leaves the card out. */
  function pick(entry: Entry, copies: number) {
    const next = new Map(picked)
    if (copies) next.set(entry.id, { entry, copies })
    else next.delete(entry.id)
    setPicked(next)
  }

  function open(list: Opened) {
    setPage(null)
    select(null)
    setFilters(NO_FILTERS)
    setOpened(list)
  }

  /** Looks through every card, whichever list was open. While choosing cards, only in that list. */
  function search(q: string) {
    if (q && opened !== 'all' && !selecting) {
      open('all')
      setFilters({ ...NO_FILTERS, q })
    } else filter({ q })
  }

  // Once open, reloading the page should not open it again.
  useEffect(() => { if (location.search) window.history.replaceState(null, '', location.pathname) }, [])

  // Shows the cards added meanwhile from another device.
  useEffect(() => {
    addEventListener('focus', reload)
    return () => removeEventListener('focus', reload)
  }, [reload])

  function changed(text: string) {
    setMessage(text)
    reload()
  }

  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => setMessage(''), 5000)
    return () => clearTimeout(timer)
  }, [message])

  const openDeck = decks.find((d) => String(d.id) === opened)
  const mood = holding ? holding.colors : filters.color ? ('CM'.includes(filters.color) ? '' : filters.color)
    : openDeck ? colorsOf(openDeck) : ''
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
    <div className={asking ? 'app with-panel' : 'app'} onPointerMove={shine}
      onClickCapture={(e) => notePress(e.target)}>
      <Galaxy counts={stats?.colors} focus={mood} panel={asking} paused={!!view || !!showing || !!playing} />
      <World deck={view || showing || playing ? undefined : openDeck} />
      <header className="top">
        <strong className="logo">mtgDB</strong>
        <input type="search" aria-label="Search your collection" placeholder="Search your cards by name, type, deck or note"
          value={opened === 'all' || selecting ? filters.q : ''} onChange={(e) => search(e.target.value)} />
        <div className="switch" role="group" aria-label="Currency">
          {(['eur', 'usd'] as const).map((c) => (
            <button key={c} aria-pressed={currency === c} aria-label={c === 'eur' ? 'Euros' : 'Dollars'}
              onClick={() => { localStorage.setItem('currency', c); setCurrency(c) }}>{c === 'eur' ? '€' : '$'}</button>
          ))}
        </div>
        <button aria-expanded={asking} disabled={!ready} onClick={() => setAsking(!asking)}>Ask for cards</button>
        <button aria-expanded={advising} disabled={!ready} onClick={() => setAdvising(true)}>Deck advisor</button>
        <button className="primary" disabled={!ready} onClick={() => setAdding({ draft: {} })}>Add cards</button>
      </header>

      <main>
        <Hero card={featured} stats={stats} history={history} currency={currency} onOpen={hold} />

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

        {stats && (
          <Collections stats={stats} currency={currency} opened={opened} searching={!!filters.q} loaded={!!page}
            onOpen={open} onChanged={(text) => (text ? changed(text) : reload())} onPlay={(deck) => { slide(); setPlaying({ deck }) }}
            onHave={(card, deck) => setAdding({ card, draft: { deck } })} onAdd={(deck) => setAdding({ draft: { deck } })} onImport={setImporting}
            onEditions={() => setChangingEditions(true)} onPrecon={() => setAddingPrecon(true)}
            version={version} onScan={() => (ON_PC ? setWithPhone('') : setScanning(''))} onSelect={select}
            onShowcase={(deck, name) => setShowing({ deck, name })}
            onVisit={(to) => { slide(); setView(to) }}
            onAdvice={(deck) => { setAdvised(deck); setAdvising(true) }}>
            <search className="filters">
              <input type="search" className="list-search" value={filters.q} onChange={(e) => filter({ q: e.target.value })}
                aria-label={`Search in ${listName}`} placeholder={`Search in ${listName}`} />
              <ManaFilter counts={shown?.colors} value={filters.color} onChange={(color) => filter({ color })} />
              <div className="selects">
                <select aria-label="Rarity" value={filters.rarity} onChange={(e) => filter({ rarity: e.target.value })}>
                  <option value="">Any rarity</option>
                  <option value="common">Common</option><option value="uncommon">Uncommon</option>
                  <option value="rare">Rare</option><option value="mythic">Mythic</option>
                  <option value="special">Special</option><option value="bonus">Bonus</option>
                </select>
                <select aria-label="Set" value={filters.set_code} onChange={(e) => filter({ set_code: e.target.value })}>
                  <option value="">Any set</option>
                  {stats?.sets.map((s) => <option key={s.code} value={s.code}>{s.name}{opened === 'all' && ` (${s.cards})`}</option>)}
                </select>
                <select aria-label="Location" value={filters.location} onChange={(e) => filter({ location: e.target.value })}>
                  <option value="">Any location</option>
                  {stats?.locations.map((l) => <option key={l}>{l}</option>)}
                </select>
                <button aria-pressed={filters.unconfirmed} onClick={() => filter({ unconfirmed: !filters.unconfirmed })}>
                  Edition to check{stats ? ` (${shown?.unconfirmed ?? 0})` : ''}
                </button>
              </div>
              <select aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value)}>
                <option value="added">Last added</option><option value="name">Name</option>
                <option value="price">Highest price</option><option value="set">Newest set</option>
                <option value="quantity">Most copies</option>
              </select>
            </search>
            {filtered && !!page?.entries && (
              <p className="found">
                {plural(page.cards, 'card')}, {money(page[currency], currency)}
                {page.places?.some((p) => p.name) && opened === 'all' && (
                  <strong>{page.places.map((p) => (p.name ? `${p.cards.toLocaleString()} in ${p.name}`
                    : plural(p.cards, 'single'))).join(', ')}</strong>
                )}
                <button className="quiet" onClick={() => setFilters(NO_FILTERS)}>Clear filters</button>
              </p>
            )}

            {page?.entries === 0 && (
              <p className="empty">{filtered ? 'None of your cards match these filters.'
                : opened === '0' ? 'You have no singles. Every card is in a deck.'
                  : `Your collection is empty.${ready ? ' Choose “Add cards” to start.' : ''}`}</p>
            )}

            <ul className="grid">
              {page?.items.map((entry) => (
                <li key={entry.id} className={picked.has(entry.id) ? 'picked' : undefined}>
                  <button className="card" aria-pressed={selecting ? picked.has(entry.id) : undefined}
                    onClick={() => (selecting ? pick(entry, picked.has(entry.id) ? 0 : entry.quantity) : hold(entry))}>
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
                    {!!entry.commander && <span className="tag">Commander</span>}
                    <small>{[
                      CONDITIONS[entry.condition], entry.finish !== 'nonfoil' && FINISHES[entry.finish], entry.location,
                    ].filter(Boolean).join(', ')}</small>
                  </button>
                  {!selecting ? <MoveMenu entry={entry} decks={decks} onMoved={changed} />
                    : picked.has(entry.id) && entry.quantity > 1 ? (
                      <label className="copies">Copies, of {entry.quantity}
                        <input type="number" min={1} max={entry.quantity} value={picked.get(entry.id)!.copies}
                          onFocus={(e) => e.target.select()}
                          onChange={(e) => pick(entry, Math.min(Math.max(Math.trunc(e.target.valueAsNumber) || 1, 1), entry.quantity))} />
                      </label>
                    ) : <p className="place">{entry.deck ?? 'Single'}</p>}
                </li>
              ))}
            </ul>
            {page && page.items.length < page.entries && (
              <button className="more" onClick={loadMore}>Show more ({page.entries - page.items.length} left)</button>
            )}
          </Collections>
        )}
        {stats && ready && (
          <Extras stats={stats} currency={currency} version={version} onChanged={changed} onCards={reload} onFind={search}
            onGot={(card, draft, wish) => setAdding({ card, draft, wish })} />
        )}

        <footer className="bottom">
          <span>{status?.prices_updated_at
            ? `Prices from Scryfall, updated ${new Date(status.prices_updated_at).toLocaleString()}` : ''}</span>
          <button disabled={!ready || running} onClick={updatePrices}>Update prices</button>
          <a href="/api/collection/export.csv" download>Export to CSV</a>
        </footer>
      </main>

      <Ask open={asking} currency={currency} onOpen={hold} onAdd={(card) => setAdding({
        card: { ...card, matched: card.name, lang: 'en' },
        draft: {
          card_id: card.card_id,
          finish: (card.finishes.includes('nonfoil') ? 'nonfoil' : card.finishes.split(',')[0]) as Finish,
        },
      })}
        onClose={() => setAsking(false)} />
      <Advisor open={advising} deck={advised} decks={decks} onPC={ON_PC} currency={currency}
        onDeck={setAdvised} onClose={() => setAdvising(false)}
        onAdd={(card) => setAdding({
          card: { ...card, matched: card.name, lang: 'en' },
          draft: {
            card_id: card.card_id,
            finish: (card.finishes.includes('nonfoil') ? 'nonfoil' : card.finishes.split(',')[0]) as Finish,
          },
        })} />

      {adding && <AddDialog currency={currency} locations={stats?.locations ?? []} decks={decks}
        initial={adding}
        onScan={adding.wish ? undefined : (deck) => { setAdding(null); setScanning(deck) }}
        onPhone={ON_PC ? (deck) => { setAdding(null); setWithPhone(deck) } : undefined}
        onPaste={(deck) => { setAdding(null); setImporting(deck) }}
        onAdded={async (copies) => {
          if (adding.wish) {
            await fulfil(adding.wish, copies).catch((e) => setError(e.message))
            setAdding(null)
            changed(`${adding.wish.name} is in your collection.`)
          } else reload()
        }} onClose={() => setAdding(null)} />}
      {changingEditions && !!page?.cards && <EditionsDialog filters={listed().toString()} cards={page.cards}
        filtered={filtered} currency={currency} onClose={() => setChangingEditions(false)}
        list={listName}
        onChanged={(text) => { setChangingEditions(false); changed(text) }} />}
      {withPhone !== null && <PhoneDialog deck={withPhone} onCards={reload} onClose={() => setWithPhone(null)} />}
      {scanning !== null && ready && stats && <ScanDialog decks={decks} currency={currency}
        initialDeck={decks.some((d) => d.name === scanning) ? scanning : ''} onClose={() => setScanning(null)}
        onAdded={(text) => { setScanning(null); changed(text) }} />}
      {addingPrecon && <PreconDialog decks={decks} currency={currency} onClose={() => setAddingPrecon(false)}
        onAdded={(text, deck) => { setAddingPrecon(false); changed(text); open(String(deck)) }} />}
      {importing !== null && <ImportDialog decks={decks} initialDeck={importing} onClose={() => setImporting(null)}
        onImported={(text) => { setImporting(null); changed(text) }} />}
      {selecting && page && <SelectionBar action={selecting} picked={picked} shown={page.items} currency={currency}
        decks={decks} deck={decks.find((d) => String(d.id) === opened)} onPick={setPicked} onCancel={() => select(null)}
        onDone={(text) => { select(null); changed(text) }} />}
      {message && <p className="toast" role="status">{message}</p>}
      {playing && <Play deck={playing.deck} onPC={ON_PC} onClose={() => setPlaying(null)} />}
      {showing && <Showcase {...showing} currency={currency} onClose={() => setShowing(null)} />}
      <Suspense fallback={<p className="toast" role="status">Opening…</p>}>
        {view === 'museum' && <Museum currency={currency} covered={!!holding || !!editing} onOpen={holdFrom} onClose={() => setView(null)} />}
        {view === 'galaxy' && <CardGalaxy currency={currency} covered={!!holding || !!editing} onOpen={holdFrom} onClose={() => setView(null)} />}
      </Suspense>
      {view === 'wallpaper' && <Wallpaper stats={stats} history={history} currency={currency} onRefresh={reload} onClose={() => setView(null)} />}
      {holding && <Holder entry={holding} list={around ?? page?.items ?? []} currency={currency} onChange={setHolding}
        onEdit={() => setEditing(holding)} onClose={putBack} />}
      {editing && <EditDialog key={editing.id} entry={editing} currency={currency}
        locations={stats?.locations ?? []} decks={decks} onClose={() => setEditing(null)} onCommander={reload}
        onSaved={() => { putBack(); reload() }} />}
    </div>
  )
}

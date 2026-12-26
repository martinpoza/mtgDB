import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { api, largeOf, plural, type GameState, type ListedCard, type PlayableDeck, type Precon } from './api'
import { Dialog } from './Dialog'
import { FullView } from './FullView'

interface Rival { kind: 'surprise' | 'deck' | 'precon' | 'list'; id?: number; file?: string; name: string; image: string | null; about: string }
interface Playable { decks: PlayableDeck[]; lists: PlayableDeck[] }
interface ReadList { total: number; commander: string[]; candidates: { oracle_id: string; name: string; image: string | null }[]; problems: { line: string; problem: string }[]; cards: [number, string][] }

const SURPRISE: Rival = { kind: 'surprise', name: 'Surprise me', image: null, about: 'A random Commander deck' }
const STYLES = { Default: 'Balanced', Cautious: 'Careful', Reckless: 'Aggressive', Hard: 'Hard', Hardest: 'Hardest, and slower' }

const Face = ({ image }: { image: string | null }) => (image
  ? <img src={largeOf(image)} alt="" /> : <span className="unknown" aria-hidden="true">?</span>)

/** Chooses the table, and then shows the game. */
export function Play({ deck, onPC, onClose }: { deck: number | null; onPC: boolean; onClose: () => void }) {
  const [game, setGame] = useState<GameState | null>(null)
  const [playable, setPlayable] = useState<Playable | null>(null)
  const [mine, setMine] = useState<number | null>(deck)
  const [rivals, setRivals] = useState<Rival[]>([SURPRISE, SURPRISE, SURPRISE])
  const [style, setStyle] = useState<keyof typeof STYLES>('Default')
  const [choosing, setChoosing] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [ending, setEnding] = useState(false)
  const [loads, setLoads] = useState(0) // loading the table again keeps the game
  const [error, setError] = useState('')

  const load = useCallback(() => api<Playable>('/game/decks').then((found) => {
    setPlayable(found)
    setMine((now) => (found.decks.some((d) => d.id === now) ? now : (found.decks.find((d) => !d.problem) ?? found.decks[0])?.id ?? null))
  }).catch((e) => setError(e.message)), [])

  useEffect(() => { if (onPC) load() }, [load, onPC])

  // Follows the start closely. Afterwards it only tells the server that the game is still being looked at.
  const state = game?.state
  useEffect(() => {
    if (!onPC) return
    const ask = () => api<GameState>('/game?looking=true').then(setGame).catch((e) => setError(e.message))
    if (!state) ask()
    const timer = setInterval(ask, state === 'starting' ? 700 : 15_000)
    return () => clearInterval(timer)
  }, [state, onPC])

  async function start() {
    setBusy(true)
    setError('')
    try {
      setGame(await api<GameState>('/game', 'POST', { deck: mine, style, rivals: rivals.map(({ kind, id, file }) => ({ kind, id, file: file ?? '' })) }))
    } catch (e) {
      setError((e as Error).message)
    }
    setBusy(false)
  }

  async function end() {
    try {
      setGame(await api<GameState>('/game', 'DELETE'))
      setEnding(false)
      setError('')
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const own = playable?.decks.find((d) => d.id === mine)
  const bar = (title: string) => (
    <header>
      <h2>{title}</h2>
      {state === 'ready' && (ending ? <>
        <span>End this game?</span>
        <button className="danger" onClick={end}>Yes, end it</button>
        <button onClick={() => setEnding(false)}>Keep playing</button>
      </> : <>
        <button onClick={() => setLoads(loads + 1)}>Reload table</button>
        <FullScreen />
        <button onClick={() => setEnding(true)}>End game</button>
      </>)}
      <button className="quiet" onClick={onClose}>{state === 'ready' ? 'Back to mtgDB' : 'Close'}</button>
    </header>
  )

  if (state === 'ready') {
    return (
      <FullView id="play" label="Your game" onClose={onClose}>
        <div className="play playing">
          {bar(game!.seats.map((s) => s.name).join(', '))}
          {error && <p className="error" role="alert">{error}</p>}
          <iframe key={loads} title="The game" onLoad={(e) => e.currentTarget.focus()} allow="autoplay; fullscreen; clipboard-write; screen-wake-lock"
            src={`http://${location.hostname}:${game!.port}/?token=${game!.token}`} />
        </div>
      </FullView>
    )
  }

  const starting = state === 'starting' || state === 'failed'
  return (
    <FullView id="play" label="Play a game" onClose={onClose}>
      <div className="play">
        {bar(starting ? 'Your table' : 'Play Commander')}
        {!onPC ? <p className="play-note">Games are played on the PC where mtgDB runs. Open mtgDB there and press Play a game.</p>
          : starting ? (
            <>
              <ul className="play-seats">
                {game!.seats.map((s, i) => (
                  <li key={i}><Face image={s.image} /><h3>{s.name}</h3><p className="lit">{i ? 'The computer' : 'You'}</p>
                    {s.notes.map((n) => <small key={n}>{n}</small>)}</li>
                ))}
              </ul>
              {state === 'failed'
                ? <div className="play-go"><p className="error" role="alert">{game!.error}</p><button className="primary" onClick={end}>Back to the table</button></div>
                : <div className="play-go"><p className="waiting" role="status">{game!.step}<i /><i /><i /></p>
                  <small>It takes under a minute.</small><button onClick={end}>Cancel</button></div>}
            </>
          ) : game && !game.installed ? (
            <p className="play-note">The game engine, Forge, is not installed on this PC. It is free, and the README of mtgDB explains how to add it.</p>
          ) : playable && !playable.decks.length ? <p className="play-note">Create a deck first, and come back to play with it.</p>
            : !playable ? !error && <p className="waiting play-note" role="status">Getting your decks<i /><i /><i /></p> : (
              <>
                <ul className="play-seats">
                  <li>
                    <Face image={own?.image ?? null} />
                    <label>You play
                      <select value={mine ?? ''} onChange={(e) => setMine(Number(e.target.value))}>
                        {playable.decks.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                      </select>
                    </label>
                    {own?.problem ? <p className="error">{own.problem}</p> : own?.notes.length
                      ? <small>Only for this game. {own.notes.join(' ')}</small> : <small>{own?.commander}</small>}
                  </li>
                  {rivals.map((r, i) => (
                    <li key={i}>
                      <button className="play-choose" onClick={() => setChoosing(i)} aria-label={`Change opponent ${i + 1}, ${r.name}`}><Face image={r.image} /></button>
                      <h3>{r.name}</h3>
                      <small>{r.about}</small>
                      <span><button className="flush lit" onClick={() => setChoosing(i)}>Change</button>
                        {rivals.length > 1 && <button className="quiet" onClick={() => setRivals(rivals.filter((_, n) => n !== i))}>Remove</button>}</span>
                    </li>
                  ))}
                </ul>
                <div className="play-go">
                  {rivals.length < 3 && <button onClick={() => setRivals([...rivals, SURPRISE])}>Add an opponent</button>}
                  <label>They play
                    <select value={style} onChange={(e) => setStyle(e.target.value as keyof typeof STYLES)}>
                      {Object.entries(STYLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select>
                  </label>
                  <button className="primary" disabled={busy || !own || !!own.problem} onClick={start}>{busy ? 'Preparing the decks…' : 'Start the game'}</button>
                </div>
              </>
            )}
        {error && <p className="error play-note" role="alert">{error}</p>}
        {!starting && <p className="credit">Rules and opponents by <a href="https://github.com/Card-Forge/forge" target="_blank" rel="noreferrer">Forge</a>, a free program.</p>}
      </div>
      {choosing !== null && playable && <Opponent playable={playable} onLists={load} onClose={() => setChoosing(null)}
        onForgotten={(id) => setRivals((now) => now.map((r) => (r.kind === 'list' && r.id === id ? SURPRISE : r)))}
        onChosen={(rival) => { setRivals(rivals.map((r, i) => (i === choosing ? rival : r))); setChoosing(null) }} />}
    </FullView>
  )
}

function FullScreen() {
  const [on, setOn] = useState(!!document.fullscreenElement)
  useEffect(() => {
    const changed = () => setOn(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', changed)
    return () => {
      document.removeEventListener('fullscreenchange', changed)
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
    }
  }, [])
  return <button onClick={(e) => (on ? document.exitFullscreen() : e.currentTarget.closest('.play')!.requestFullscreen()).catch(() => {})}>
    {on ? 'Leave full screen' : 'Full screen'}</button>
}

const TABS = { precon: 'Precons', deck: 'My decks', list: 'Pasted decks' }

/** Where an opponent's deck comes from. */
function Opponent({ playable, onChosen, onLists, onForgotten, onClose }: {
  playable: Playable
  onChosen: (rival: Rival) => void
  onLists: () => Promise<void>
  onForgotten: (id: number) => void
  onClose: () => void
}) {
  const [tab, setTab] = useState<keyof typeof TABS>('precon')
  const [query, setQuery] = useState('')
  const [precons, setPrecons] = useState<Precon[] | null>(null)
  const [error, setError] = useState('')
  const [pasting, setPasting] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (tab !== 'precon') return
    let current = true
    const timer = setTimeout(() => {
      api<{ items: Precon[] }>(`/precons?q=${encodeURIComponent(query)}`)
        .then((f) => { if (current) { setPrecons(f.items.filter((p) => p.type === 'Commander Deck')); setError('') } })
        .catch((e) => current && setError(e.message))
    }, 150)
    return () => { current = false; clearTimeout(timer) }
  }, [query, tab])

  async function precon(p: Precon) {
    setBusy(true)
    try {
      const { items } = await api<{ items: ListedCard[] }>(`/precons/${encodeURIComponent(p.file)}`)
      onChosen({ kind: 'precon', file: p.file, name: p.name, about: p.set_name, image: items.find((i) => i.commander && i.image)?.image ?? null })
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

  async function forget(id: number) {
    try {
      await api(`/game/lists/${id}`, 'DELETE')
      onForgotten(id)
      await onLists()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const rows = (kind: 'deck' | 'list', decks: PlayableDeck[]) => (
    <ul className="set-list">
      {decks.map((d) => (
        <li key={d.id} className="play-row">
          <button type="button" disabled={!!d.problem} onClick={() => onChosen({ kind, id: d.id, name: d.name, image: d.image, about: d.commander })}>
            <span>{d.name}<small>{d.problem ?? d.commander}</small></span>
          </button>
          {kind === 'list' && <button type="button" className="quiet" aria-label={`Forget ${d.name}`} onClick={() => forget(d.id)}>Forget</button>}
        </li>
      ))}
    </ul>
  )

  return (
    <Dialog title="Choose an opponent" onClose={onClose}>
      <div className="deck-actions">
        <button type="button" className="flush lit" onClick={() => onChosen(SURPRISE)}>Surprise me</button>
        {Object.entries(TABS).map(([k, name]) => (
          <button key={k} type="button" aria-pressed={tab === k} onClick={() => { setTab(k as keyof typeof TABS); setError('') }}>{name}</button>
        ))}
      </div>
      {tab === 'precon' && (busy ? <p className="waiting" role="status">Getting its cards<i /><i /><i /></p> : <>
        <label>Name of the deck, its set or its year
          <input type="search" data-autofocus placeholder="Elven Empire, Warhammer, 2023…" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        {precons?.length === 0 && <p>No Commander precon matches that.</p>}
        <ul className="set-list">
          {precons?.map((p) => (
            <li key={p.file}><button type="button" onClick={() => precon(p)}>
              <span>{p.name}<small>{p.set_name}</small></span><span className="price">{p.released_at.slice(0, 4)}</span>
            </button></li>
          ))}
        </ul>
      </>)}
      {tab === 'deck' && rows('deck', playable.decks)}
      {tab === 'list' && (pasting || !playable.lists.length
        ? <Paste onSaved={async (rival) => { await onLists(); onChosen(rival) }} />
        : <>{rows('list', playable.lists)}<button type="button" className="flush" onClick={() => setPasting(true)}>Paste another deck</button></>)}
      {error && <p className="error" role="alert">{error}</p>}
    </Dialog>
  )
}

/** A deck copied from Moxfield or another page. It is saved only to play against it. */
function Paste({ onSaved }: { onSaved: (rival: Rival) => void }) {
  const [text, setText] = useState('')
  const [read, setRead] = useState<ReadList | null>(null)
  const [name, setName] = useState('')
  const [leaders, setLeaders] = useState<string[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      if (!read) {
        const found = await api<ReadList>('/game/lists/read', 'POST', { text })
        if (!found.total) throw new Error('There are no cards in this list.')
        if (!found.candidates.length) throw new Error('None of these cards can be a commander. Copy the whole deck, with its commander.')
        setRead(found)
        setLeaders(found.commander)
        setName(found.candidates.find((c) => c.oracle_id === found.commander[0])?.name.split(',')[0] ?? '')
      } else {
        const { id } = await api<{ id: number }>('/game/lists', 'POST', { name, commander: leaders.filter(Boolean), cards: read.cards })
        const chosen = read.candidates.find((c) => c.oracle_id === leaders[0])
        onSaved({ kind: 'list', id, name: name.trim(), image: chosen?.image ?? null, about: chosen?.name ?? '' })
        return
      }
    } catch (e) {
      setError((e as Error).message)
    }
    setBusy(false)
  }

  return (
    <form onSubmit={submit}>
      {!read ? <>
        <p className="hint">In Moxfield, open the deck, choose Export and copy its text. Moxfield does not let other programs get decks from a link.</p>
        <label>The deck, one card per line
          <textarea required rows={9} maxLength={1_000_000} placeholder={'1 Lathril, Blade of the Elves\n1 Sol Ring\n30 Forest'} value={text} onChange={(e) => setText(e.target.value)} />
        </label>
      </> : <>
        <p>{plural(read.total, 'card')} read{read.problems.length > 0 && `. Not understood: ${read.problems.map((p) => p.line).join(', ')}`}</p>
        <label>Commander
          <select required value={leaders[0] ?? ''} onChange={(e) => setLeaders([e.target.value, ...leaders.slice(1).filter((l) => l !== e.target.value)])}>
            <option value="" disabled>Choose it</option>
            {read.candidates.map((c) => <option key={c.oracle_id} value={c.oracle_id}>{c.name}</option>)}
          </select>
        </label>
        {read.candidates.length > 1 && (
          <label>Second commander, only for partners
            <select value={leaders[1] ?? ''} disabled={!leaders[0]} onChange={(e) => setLeaders([leaders[0], e.target.value])}>
              <option value="">None</option>
              {read.candidates.filter((c) => c.oracle_id !== leaders[0]).map((c) => <option key={c.oracle_id} value={c.oracle_id}>{c.name}</option>)}
            </select>
          </label>
        )}
        <label>Name
          <input required maxLength={100} pattern=".*\S.*" title="Write a name" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
      </>}
      {error && <p className="error" role="alert">{error}</p>}
      <footer>
        {read && <button type="button" onClick={() => { setRead(null); setError('') }}>Change the list</button>}
        <button className="primary" disabled={busy}>{read ? 'Play against it' : 'Read the deck'}</button>
      </footer>
    </form>
  )
}

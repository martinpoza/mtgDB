import { useEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react'
import { api, money, plural, type Currency, type Deck, type NameMatch, type Stats, type Summary } from './api'
import { Bench } from './Bench'
import { CommanderDialog } from './CommanderDialog'
import { Combos } from './Combos'
import { DeckAnalysis } from './DeckAnalysis'
import { Dialog } from './Dialog'
import { Arrow } from './MoveMenu'
import { Practice } from './Practice'
import type { Action } from './SelectionBar'
import { ShareDialog } from './ShareDialog'
import { setSound, slide, soundOn } from './sound'
import { colorsOf, lightOf } from './World'
import { isStill, setMotion } from './motion'

/** Which list is open: every card, the singles ('0'), or a deck id. */
export type Opened = string | null
/** A view of the collection that fills the screen. */
export type View = 'museum' | 'galaxy' | 'wallpaper'

/** One row for all cards, each deck and the singles. The open one shows its list, given as children. */
export function Collections({ stats, currency, opened, searching, loaded, children, onOpen, onChanged, onAdd, onImport, onEditions, onPrecon, onScan, onSelect, onAdvice, onShowcase, onVisit, onPlay, onHave, version }: {
  stats: Stats
  currency: Currency
  opened: Opened
  searching: boolean
  loaded: boolean
  children: ReactNode
  onOpen: (opened: Opened) => void
  onChanged: (message?: string) => void
  onAdd: (deck: string) => void
  onPlay: (deck: number | null) => void
  onHave: (card: NameMatch, deck: string) => void
  onAdvice: (deck: number) => void
  onShowcase: (deck: string | null, name: string) => void
  onVisit: (view: View) => void
  onImport: (deck: string) => void
  onEditions: () => void
  onPrecon: () => void
  onScan: () => void
  onSelect: (action: Action) => void
  version: number
}) {
  const [creating, setCreating] = useState(false)
  const [sound, setSoundShown] = useState(soundOn)
  const [motion, setMotionShown] = useState(() => !isStill())
  const open = useRef<HTMLLIElement>(null)

  const rows: { id: string; name: string; summary: Summary; deck?: Deck }[] = [
    { id: 'all', name: 'All cards', summary: stats },
    ...stats.decks.map((d) => ({ id: String(d.id), name: d.name, summary: d, deck: d })),
    { id: '0', name: 'Singles', summary: stats.singles },
  ]

  // Runs again when the list arrives: before that the page can be too short to scroll.
  // A new deck has no row until the totals arrive.
  const listed = rows.some((r) => r.id === opened)
  useEffect(() => {
    if (opened === null) return
    // Writing in the search of the list should not move the page.
    if (document.activeElement?.matches('input') && open.current?.contains(document.activeElement)) return
    const still = isStill()
    open.current?.scrollIntoView({ block: 'start', behavior: still ? 'auto' : 'smooth' })
  }, [opened, searching, loaded, listed])

  return (
    <section className="collections" aria-label="Your decks and singles">
      <header>
        <h2>Decks and singles</h2>
        <button onClick={onScan}>Scan cards</button>
        <button onClick={onPrecon}>Add a precon</button>
        <button onClick={() => onImport('')}>Import a list</button>
        <button className="primary" onClick={() => setCreating(true)}>Create deck</button>
      </header>
      <div className="collections-view">
        {stats.cards > 0 && <>
          {stats.decks.length > 0 && <button className="lit" onClick={() => onPlay(null)}>Play a game</button>}
          <button onClick={() => onShowcase(null, 'your collection')}>Showcase</button>
          <button onClick={() => onVisit('museum')}>Museum</button>
          <button onClick={() => onVisit('galaxy')}>Galaxy</button>
          <button onClick={() => onVisit('wallpaper')}>Wallpaper</button>
        </>}
        <button aria-pressed={sound} onClick={() => { setSound(!sound); setSoundShown(!sound) }}>{sound ? 'Sound on' : 'Sound off'}</button>
        <button aria-pressed={motion} onClick={() => { setMotion(!motion); setMotionShown(!motion) }}>{motion ? 'Motion on' : 'Motion off'}</button>
      </div>
      <ul>
        {rows.map(({ id, name, summary, deck }) => (
          <li key={id} id={`list-${id}`} ref={opened === id ? open : undefined}>
            {opened === id && deck?.face?.image ? <Chapter deck={deck} currency={currency} onClose={() => {
              slide()
              onOpen(null)
              requestAnimationFrame(() => document.getElementById(`list-${id}`)?.scrollIntoView({ block: 'center' }))
            }} /> : <button className="collection" aria-expanded={opened === id} onClick={() => { slide(); onOpen(opened === id ? null : id) }}>
              <span className="collection-name">{name}<small>{plural(summary.cards, 'card')}</small></span>
              <span className="covers">
                {summary.covers.map((c) => <img key={c} src={c.replace('/normal/', '/small/')} alt="" loading="lazy" />)}
              </span>
              <span className="collection-value">{money(summary[currency], currency)}</span>
              <Arrow />
            </button>}
            {opened === id && (
              <div className="opened">
                {!deck && (
                  <div className="deck-actions">
                    <button className="primary" onClick={() => onAdd('')}>Add cards</button>
                    <button onClick={() => onImport('')}>Import a list</button>
                    {summary.cards > 0 && (
                      <>
                        <button onClick={() => onSelect('move')}>Move cards</button>
                        <button onClick={() => onSelect('remove')}>Remove cards</button>
                        <button onClick={onEditions}>Change editions</button>
                      </>
                    )}
                  </div>
                )}
                {deck && (
                  <DeckActions deck={deck} version={version} currency={currency} onShowcase={() => onShowcase(String(deck.id), deck.name)} onEditions={onEditions} onSelect={onSelect} onAdvice={() => onAdvice(deck.id)} onPlay={() => onPlay(deck.id)} onAdd={() => onAdd(deck.name)} onImport={() => onImport(deck.name)}
                    onChanged={onChanged} onDeleted={() => { onOpen(null); onChanged() }} />
                )}
                {deck && <Bench key={deck.id} deck={deck} version={version} currency={currency} onChanged={onChanged} onHave={(card) => onHave(card, deck.name)} />}
                {deck && !deck.cards
                  ? <p className="empty">This deck is empty. Add its cards one by one, or import a list.</p> : children}
                {!!deck?.face?.artist && <p className="credit">Background: {deck.face.name}, art by {deck.face.artist}</p>}
              </div>
            )}
          </li>
        ))}
      </ul>
      {creating && (
        <CreateDeck onClose={() => setCreating(false)}
          onCreated={(id) => { setCreating(false); onChanged(); onOpen(String(id)) }} />
      )}
    </section>
  )
}

/** Presents the open deck on a whole screen, over its own art. */
function Chapter({ deck, currency, onClose }: { deck: Deck; currency: Currency; onClose: () => void }) {
  const colors = colorsOf(deck)
  return (
    <section className="chapter" aria-label={deck.name}
      style={{ '--light': lightOf(colors), '--light-2': lightOf(colors, 1) } as CSSProperties}>
      <div className="chapter-text">
        <h3 className="chapter-name">{deck.name}</h3>
        {deck.commanders.length > 0 && <span className="lit">{deck.face!.name}</span>}
        <span className="chapter-facts">
          <span>{plural(deck.cards, 'card')}</span>
          {[...colors].map((c) => <img key={c} src={`https://svgs.scryfall.io/card-symbols/${c}.svg`} alt="" width="22" height="22" />)}
        </span>
        <span className="chapter-value">{money(deck[currency], currency)}</span>
        <div className="chapter-go">
          <button onClick={(e) => e.currentTarget.closest('li')!.querySelector('.opened')!
            .scrollIntoView({ behavior: isStill() ? 'auto' : 'smooth' })}>See the cards <Arrow /></button>
          <button className="quiet" onClick={onClose}>Close the deck</button>
        </div>
      </div>
      <div className="chapter-cards">
        {deck.covers.map((c) => <img key={c} src={c} alt="" />)}
      </div>
    </section>
  )
}

function CreateDeck({ onCreated, onClose }: { onCreated: (id: number) => void; onClose: () => void }) {
  const [name, setName] = useState('')
  const [error, setError] = useState('')

  async function save(event: FormEvent) {
    event.preventDefault()
    try {
      onCreated((await api<{ id: number }>('/decks', 'POST', { name })).id)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  return (
    <Dialog title="Create deck" onClose={onClose}>
      <form onSubmit={save}>
        <label>Name of the deck
          <input data-autofocus required maxLength={100} pattern=".*\S.*" title="Write a name" value={name}
            onChange={(e) => setName(e.target.value)} />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <footer><button className="primary">Create deck</button></footer>
      </form>
    </Dialog>
  )
}

function DeckActions({ deck, version, currency, onShowcase, onAdvice, onPlay, onAdd, onImport, onEditions, onSelect, onChanged, onDeleted }: {
  deck: Deck
  version: number
  currency: Currency
  onShowcase: () => void
  onAdvice: () => void
  onPlay: () => void
  onAdd: () => void
  onImport: () => void
  onEditions: () => void
  onSelect: (action: Action) => void
  onChanged: () => void
  onDeleted: () => void
}) {
  const [choosing, setChoosing] = useState(false)
  const [analysing, setAnalysing] = useState(false)
  const [combos, setCombos] = useState(false)
  const [practising, setPractising] = useState(false)
  const [sharing, setSharing] = useState(false)
  const [mode, setMode] = useState<'rename' | 'delete' | null>(null)
  const [name, setName] = useState(deck.name)
  const [error, setError] = useState('')

  async function send(method: string, done: () => void, body?: unknown) {
    try {
      await api(`/decks/${deck.id}`, method, body)
      setMode(null)
      setError('')
      done()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  return (
    <>
    {deck.cards > 0 && (
      <div className="deck-actions deck-tools">
        <button onClick={onPlay}>Play a game</button>
        <button onClick={() => setPractising(true)}>Practice hands</button>
        <button aria-expanded={combos} onClick={() => setCombos(!combos)}>Find combos</button>
        <button onClick={onAdvice}>Ask the advisor</button>
        <button aria-expanded={analysing} onClick={() => setAnalysing(!analysing)}>Analyse</button>
        <button onClick={onShowcase}>Showcase</button>
        <button onClick={() => setSharing(true)}>Share</button>
      </div>
    )}
    <div className="deck-actions">
      {mode === 'rename' ? (
        <form onSubmit={(e) => { e.preventDefault(); send('PATCH', onChanged, { name }) }}>
          <input autoFocus required maxLength={100} aria-label="Deck name" value={name}
            onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setMode(null)} />
          <button className="primary">Save name</button>
          <button type="button" className="quiet" onClick={() => setMode(null)}>Cancel</button>
        </form>
      ) : mode === 'delete' ? (
        <>
          <span>Delete {deck.name}? Its cards stay in your collection as singles.</span>
          <button className="danger" onClick={() => send('DELETE', onDeleted)}>Yes, delete the deck</button>
          <button onClick={() => setMode(null)}>Keep</button>
        </>
      ) : (
        <>
          <button className="primary" onClick={onAdd}>Add cards</button>
          <button onClick={onImport}>Import a list</button>
          {deck.cards > 0 && <button onClick={() => setChoosing(true)}>{deck.commanders.length ? 'Change commander' : 'Choose commander'}</button>}
          {deck.cards > 0 && <button onClick={() => onSelect('move')}>Move cards</button>}
          {deck.cards > 0 && <button onClick={() => onSelect('remove')}>Remove cards</button>}
          {deck.cards > 0 && <button onClick={onEditions}>Change editions</button>}
          <button className="quiet" onClick={() => { setName(deck.name); setMode('rename') }}>Rename</button>
          <button className="quiet" onClick={() => setMode('delete')}>Delete deck</button>
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
    {choosing && <CommanderDialog deck={deck} onClose={() => setChoosing(false)}
      onChosen={() => { setChoosing(false); onChanged() }} />}
    {practising && <Practice deck={deck} onClose={() => setPractising(false)} />}
    {sharing && <ShareDialog deck={deck} currency={currency} onClose={() => setSharing(false)} />}
    {combos && deck.cards > 0 && <Combos deck={deck.id} version={version} currency={currency} />}
    {analysing && deck.cards > 0 && <DeckAnalysis deck={deck.id} version={version} onChanged={onChanged} />}
    </>
  )
}

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { api, money, plural, type Currency, type Deck, type Stats, type Summary } from './api'
import { CommanderDialog } from './CommanderDialog'
import { DeckAnalysis } from './DeckAnalysis'
import { Dialog } from './Dialog'
import { Arrow } from './MoveMenu'
import type { Action } from './SelectionBar'

/** Which list is open: every card, the singles ('0'), or a deck id. */
export type Opened = string | null

/** One row for all cards, each deck and the singles. The open one shows its list, given as children. */
export function Collections({ stats, currency, opened, searching, loaded, children, onOpen, onChanged, onAdd, onImport, onEditions, onPrecon, onScan, onSelect, onAdvice, version }: {
  stats: Stats
  currency: Currency
  opened: Opened
  searching: boolean
  loaded: boolean
  children: ReactNode
  onOpen: (opened: Opened) => void
  onChanged: () => void
  onAdd: (deck: string) => void
  onAdvice: (deck: number) => void
  onImport: (deck: string) => void
  onEditions: () => void
  onPrecon: () => void
  onScan: () => void
  onSelect: (action: Action) => void
  version: number
}) {
  const [creating, setCreating] = useState(false)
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
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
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
      <ul>
        {rows.map(({ id, name, summary, deck }) => (
          <li key={id} ref={opened === id ? open : undefined}>
            <button className="collection" aria-expanded={opened === id} onClick={() => onOpen(opened === id ? null : id)}>
              <span className="collection-name">{name}<small>{plural(summary.cards, 'card')}</small></span>
              <span className="covers">
                {summary.covers.map((c) => <img key={c} src={c.replace('/normal/', '/small/')} alt="" loading="lazy" />)}
              </span>
              <span className="collection-value">{money(summary[currency], currency)}</span>
              <Arrow />
            </button>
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
                  <DeckActions deck={deck} version={version} onEditions={onEditions} onSelect={onSelect} onAdvice={() => onAdvice(deck.id)} onAdd={() => onAdd(deck.name)} onImport={() => onImport(deck.name)}
                    onChanged={onChanged} onDeleted={() => { onOpen(null); onChanged() }} />
                )}
                {deck && !deck.cards
                  ? <p className="empty">This deck is empty. Add its cards one by one, or import a list.</p> : children}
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

function DeckActions({ deck, version, onAdvice, onAdd, onImport, onEditions, onSelect, onChanged, onDeleted }: {
  deck: Deck
  version: number
  onAdvice: () => void
  onAdd: () => void
  onImport: () => void
  onEditions: () => void
  onSelect: (action: Action) => void
  onChanged: () => void
  onDeleted: () => void
}) {
  const [choosing, setChoosing] = useState(false)
  const [analysing, setAnalysing] = useState(false)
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
          {deck.cards > 0 && <button onClick={onAdvice}>Ask the advisor</button>}
          <button onClick={onImport}>Import a list</button>
          {deck.cards > 0 && <button onClick={() => setChoosing(true)}>{deck.commanders.length ? 'Change commander' : 'Choose commander'}</button>}
          {deck.cards > 0 && <button onClick={() => onSelect('move')}>Move cards</button>}
          {deck.cards > 0 && <button onClick={() => onSelect('remove')}>Remove cards</button>}
          {deck.cards > 0 && <button onClick={onEditions}>Change editions</button>}
          {deck.cards > 0 && <button aria-expanded={analysing} onClick={() => setAnalysing(!analysing)}>Analyse</button>}
          <button className="quiet" onClick={() => { setName(deck.name); setMode('rename') }}>Rename</button>
          <button className="quiet" onClick={() => setMode('delete')}>Delete deck</button>
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
    {choosing && <CommanderDialog deck={deck} onClose={() => setChoosing(false)}
      onChosen={() => { setChoosing(false); onChanged() }} />}
    {analysing && deck.cards > 0 && <DeckAnalysis deck={deck.id} version={version} onChanged={onChanged} />}
    </>
  )
}

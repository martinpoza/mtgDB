import { useEffect, useMemo, useRef, useState } from 'react'
import { api, largeOf, plural, type Deck } from './api'
import { isLand, isSpent, odds, pieces, shuffle, type DeckCard, type Piece } from './hands'
import { slide } from './sound'

interface Table {
  library: Piece[]
  hand: Piece[]
  played: Piece[]
  graveyard: Piece[]
  command: Piece[]
  tapped: number[]
  turn: number // 0 while choosing the hand
  mulligans: number
  bottom: number // cards still to put at the bottom
}

const percent = (share: number) => `${Math.round(share * 100)}%`

/** Draws hands of a deck and plays its first turns. */
export function Practice({ deck, onClose }: { deck: Deck; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [cards, setCards] = useState<DeckCard[] | null>(null)
  const [past, setPast] = useState<Table[]>([])
  const [table, setTable] = useState<Table | null>(null)
  const [error, setError] = useState('')
  const all = useMemo(() => cards && pieces(cards), [cards])
  const expected = useMemo(() => all && odds(all.library), [all])

  useEffect(() => {
    const element = dialog.current!
    if (!element.open) element.showModal()
    return () => element.close()
  }, [])
  useEffect(() => {
    api<DeckCard[]>(`/decks/${deck.id}/cards`).then((found) => {
      setCards(found)
      setTable(deal(pieces(found), 0))
    }).catch((e) => setError(e.message))
  }, [deck.id])

  function deal(from: { library: Piece[]; command: Piece[] }, mulligans: number): Table {
    const mixed = shuffle(from.library)
    // Commander is played by several people, so the first mulligan is free.
    const paid = Math.max(0, mulligans - (from.command.length ? 1 : 0))
    slide()
    return { library: mixed.slice(7), hand: mixed.slice(0, 7), played: [], graveyard: [], command: from.command,
      tapped: [], turn: 0, mulligans, bottom: Math.min(paid, 7) }
  }

  function change(next: Table) {
    slide()
    setPast([...past, table!])
    setTable(next)
  }
  const without = (list: Piece[], piece: Piece) => list.filter((p) => p.key !== piece.key)

  function play(piece: Piece) {
    const t = table!
    if (t.bottom) return change({ ...t, hand: without(t.hand, piece), library: [...t.library, piece], bottom: t.bottom - 1 })
    if (!t.turn) return
    const spent = isSpent(piece.card)
    change({ ...t, hand: without(t.hand, piece), command: without(t.command, piece),
      played: spent ? t.played : [...t.played, piece], graveyard: spent ? [...t.graveyard, piece] : t.graveyard })
  }
  function draw(t: Table): Table {
    return { ...t, hand: [...t.hand, ...t.library.slice(0, 1)], library: t.library.slice(1) }
  }
  function tap(piece: Piece) {
    const t = table!
    change({ ...t, tapped: t.tapped.includes(piece.key) ? t.tapped.filter((k) => k !== piece.key) : [...t.tapped, piece.key] })
  }

  const hand = table?.hand ?? []
  const lands = hand.filter((p) => isLand(p.card)).length
  const spells = hand.filter((p) => !isLand(p.card))
  const cost = spells.length ? spells.reduce((sum, p) => sum + p.card.cmc, 0) / spells.length : 0
  const onTable = table?.played.filter((p) => isLand(p.card)) ?? []
  const free = onTable.filter((p) => !table!.tapped.includes(p.key)).length

  const picture = (piece: Piece, act: () => void, label: string, disabled = false) => (
    <li key={piece.key}><button className={`play-card ${table!.tapped.includes(piece.key) ? 'tapped' : ''}`}
      disabled={disabled} aria-label={`${label} ${piece.card.name}`} onClick={act}>
      {piece.card.image ? <img src={largeOf(piece.card.image)} alt="" draggable={false} /> : <span>{piece.card.name}</span>}
    </button></li>
  )

  return (
    <dialog id="practice" ref={dialog} aria-label={`Practice with ${deck.name}`} onCancel={(e) => { e.preventDefault(); onClose() }}>
      <header>
        <h2>{deck.name}</h2>
        {!!past.length && <button className="quiet" onClick={() => { setTable(past[past.length - 1]); setPast(past.slice(0, -1)) }}>Undo</button>}
        {all && <button onClick={() => { setPast([]); setTable(deal(all, 0)) }}>New hand</button>}
        <button className="quiet" onClick={onClose}>Close</button>
      </header>
      {error && <p className="error" role="alert">{error}</p>}
      {table && <div className="practice-body">
        <div className="practice-table">
          {!table.turn ? (
            <div className="practice-start">
              <p className="practice-big">{plural(lands, 'land')}, {plural(spells.length, 'spell')}</p>
              <p>{spells.length ? `Its spells cost ${cost.toFixed(1)} mana on average. ` : ''}
                {lands < 2 ? 'Few lands: most players would take another hand.'
                  : lands > 5 ? 'Mostly lands: most players would take another hand.' : 'Enough lands to start.'}</p>
              {table.bottom > 0 ? <p className="lit">Choose {plural(table.bottom, 'card')} to put at the bottom of the deck.</p> : (
                <div className="deck-actions">
                  <button className="primary" onClick={() => change({ ...draw(table), turn: 1 })}>Keep and start</button>
                  <button onClick={() => { setPast([]); setTable(deal(all!, table.mulligans + 1)) }}>
                    Mulligan{all!.command.length > 0 && table.mulligans === 0 ? ', the first is free' : ''}</button>
                </div>
              )}
              {expected && all!.library.length >= 10 && <p className="hint">In 10,000 hands of this deck, {percent(expected.good)} have
                2 to 4 lands and {percent(expected.third)} reach 3 lands by turn 3. The average is {expected.lands.toFixed(1)} lands.</p>}
            </div>
          ) : <>
            <div className="deck-actions">
              <p className="practice-big">Turn {table.turn}</p>
              <button className="primary" disabled={!table.library.length}
                onClick={() => change({ ...draw(table), turn: table.turn + 1, tapped: [] })}>Next turn</button>
              <button disabled={!table.library.length} onClick={() => change(draw(table))}>Draw a card</button>
              <span className="soft">{free} of {plural(onTable.length, 'land')} untapped, {table.library.length} in the deck, {table.graveyard.length} in the graveyard</span>
            </div>
            {!table.played.length && <p className="soft">Press a card in your hand to play it. Press it again on the table to tap it.</p>}
            <ul className="cards-row">{[...table.played.filter((p) => !isLand(p.card)), ...onTable].map((p) => picture(p, () => tap(p), 'Tap'))}</ul>
          </>}
        </div>
        <div className="practice-hand">
          <ul className="cards-row">
            {table.command.map((p) => <li key={p.key} className="in-command"><button className="play-card" disabled={!table.turn || !!table.bottom}
              aria-label={`Play your commander ${p.card.name}`} onClick={() => play(p)}>
              {p.card.image ? <img src={largeOf(p.card.image)} alt="" draggable={false} /> : p.card.name}</button><small className="lit">Commander</small></li>)}
            {hand.map((p) => picture(p, () => play(p), table.bottom ? 'Put at the bottom' : 'Play', !table.turn && !table.bottom))}
          </ul>
        </div>
      </div>}
    </dialog>
  )
}

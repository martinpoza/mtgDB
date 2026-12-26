import { useEffect, useState } from 'react'
import { api, money, plural, type Combo, type Currency, type DeckCombos } from './api'

const FIRST = 6

/** Text with its mana symbols, as {2} or {W}, drawn. */
function Symbols({ text }: { text: string }) {
  return text.split(/(\{[^{}\s]+\})/).map((part, i) => (i % 2
    ? <img key={i} className="mana" alt={part} src={`https://svgs.scryfall.io/card-symbols/${part.slice(1, -1).replaceAll('/', '')}.svg`} />
    : part))
}

function One({ combo, currency }: { combo: Combo; currency: Currency }) {
  const [open, setOpen] = useState(false)
  return (
    <li className="combo">
      <ul className="combo-cards">
        {combo.cards.map((c) => (
          <li key={c.oracle_id} className={c.here ? undefined : 'missing'}>
            {c.image ? <img src={c.image} alt="" loading="lazy" /> : <span className="no-image" />}
            {c.name}
            {!c.here && <small>{c.owned ? `Missing here, you own ${c.owned}` : `Missing, ${money(c[currency], currency)}`}</small>}
          </li>
        ))}
      </ul>
      <div>
        <p className="combo-gives">{combo.gives.join(', ')}</p>
        {combo.needs.length > 0 && <p>You also need: {combo.needs.join(', ')}</p>}
        <button className="flush" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide the steps' : 'How it works'}</button>
        {open && <div className="combo-steps">
          {combo.before && <p className="soft"><Symbols text={combo.before} /></p>}
          {combo.mana && <p className="soft">Mana needed: <Symbols text={combo.mana} /></p>}
          <ol>{combo.steps.map((s, i) => <li key={i}><Symbols text={s} /></li>)}</ol>
          <a href={combo.url} target="_blank" rel="noreferrer">See it on Commander Spellbook</a>
        </div>}
      </div>
    </li>
  )
}

function Kind({ title, empty, combos, currency }: { title: string; empty: string; combos: Combo[]; currency: Currency }) {
  const [all, setAll] = useState(false)
  return (
    <section>
      <h3>{title}</h3>
      {combos.length ? <ul>{(all ? combos : combos.slice(0, FIRST)).map((c) => <One key={c.id} combo={c} currency={currency} />)}</ul>
        : <p className="soft">{empty}</p>}
      {!all && combos.length > FIRST && <button className="more" onClick={() => setAll(true)}>Show {combos.length - FIRST} more</button>}
    </section>
  )
}

/** The combos a deck has, and those it is one card away from. */
export function Combos({ deck, version, currency }: { deck: number; version: number; currency: Currency }) {
  const [found, setFound] = useState<DeckCombos | null>(null)
  const [error, setError] = useState('')
  const [again, setAgain] = useState(0)

  useEffect(() => {
    let current = true
    setError('')
    api<DeckCombos>(`/decks/${deck}/combos`).then((f) => current && setFound(f)).catch((e) => current && setError(e.message))
    return () => { current = false }
  }, [deck, version, again])

  if (error) return <p className="error" role="alert">{error} <button onClick={() => setAgain(again + 1)}>Try again</button></p>
  if (!found) return <p className="waiting" role="status">Looking for combos<i /><i /><i /></p>
  return (
    <div className="combos">
      <Kind title={found.ready.length ? `${plural(found.ready.length, 'combo')} in this deck` : 'In this deck'} currency={currency}
        empty="This deck has no known combo yet." combos={found.ready} />
      <Kind title="One card away" empty="No known combo is one card away." combos={found.almost} currency={currency} />
      <p className="hint">Combos from <a href="https://commanderspellbook.com" target="_blank" rel="noreferrer">Commander Spellbook</a>, the most played first.</p>
    </div>
  )
}

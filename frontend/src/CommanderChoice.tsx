import { useState } from 'react'
import { api, type Deck, type Entry } from './api'

/** Makes a card the commander of its deck, if it can be. */
export function CommanderChoice({ entry, decks, onDone }: {
  entry: Entry
  decks: Deck[]
  onDone: (message: string) => void
}) {
  const [error, setError] = useState('')
  const deck = decks.find((d) => d.id === entry.deck_id)
  if (!deck || (!entry.can_lead && !entry.commander)) return null
  const now = deck.commanders
  const leads = now.includes(entry.oracle_id)

  async function choose(ids: string[], message: string) {
    try {
      await api(`/decks/${deck!.id}/commander`, 'PUT', { oracle_ids: ids })
      onDone(message)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  return (
    <div className="commander-choice">
      {leads ? (
        <button type="button" onClick={() => choose(now.filter((id) => id !== entry.oracle_id), `${entry.name} is no longer a commander of ${deck.name}.`)}>
          Remove as commander</button>
      ) : (
        <>
          <button type="button" onClick={() => choose([entry.oracle_id], `${entry.name} is the commander of ${deck.name}.`)}>Make commander</button>
          {now.length === 1 && (
            <button type="button" onClick={() => choose([now[0], entry.oracle_id], `${entry.name} is the second commander of ${deck.name}.`)}>
              Add as second commander</button>
          )}
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  )
}

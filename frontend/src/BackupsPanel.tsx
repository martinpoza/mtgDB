import { useState } from 'react'
import { api, plural, type Backup } from './api'
import type { PanelProps } from './Extras'
import { useLoad } from './useLoad'

const KINDS = { auto: 'Automatic', manual: 'Made by you', 'before-restore': 'Before going back', uploaded: 'From a file' }

export function BackupsPanel({ version, onChanged }: PanelProps) {
  const { data, error, send } = useLoad<Backup[]>('/backups', version)
  const [asking, setAsking] = useState('')
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)

  async function restore(backup: Backup) {
    setBusy(true)
    try {
      const { cards } = await api<{ cards: number }>(`/backups/${backup.name}/restore`, 'POST')
      setAsking('')
      setProblem('')
      onChanged(`Your collection is back as it was, with ${plural(cards, 'card')}.`)
    } catch (e) {
      setProblem((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <p className="hint">mtgDB makes a copy by itself when it opens, when it closes and every hour, if something changed.
        The copies are on this same PC, so download one now and then and keep it somewhere else.</p>
      <div className="deck-actions">
        <button className="primary" onClick={async () => { if (await send('/backups', 'POST')) onChanged('Backup made.') }}>Back up now</button>
        <label className="file-button">Open a backup file
          <input type="file" accept=".db" onChange={async (e) => {
            const input = e.target
            const file = input.files?.[0]
            if (file && await send('/backups/upload', 'POST', file)) onChanged('The file is in the list. Choose “Go back to this” to use it.')
            input.value = ''
          }} />
        </label>
      </div>
      {(problem || error) && <p className="error" role="alert">{problem || error}</p>}
      {data?.length === 0 && <p className="hint">There are no copies yet.</p>}
      <ul className="rows">
        {data?.map((b) => (
          <li key={b.name}>
            <span className="row-name">{new Date(b.at).toLocaleString(undefined, { dateStyle: 'long', timeStyle: 'short' })}
              <small>{KINDS[b.kind]}{b.cards === null ? ', damaged' : `, ${plural(b.cards, 'card')} and ${plural(b.decks!, 'deck')}`}</small></span>
            {asking === b.name ? (
              <span className="row-actions">
                <span>Replace what you have now? A copy of it is kept.</span>
                <button className="danger" disabled={busy} onClick={() => restore(b)}>Yes, go back</button>
                <button disabled={busy} onClick={() => setAsking('')}>Cancel</button>
              </span>
            ) : (
              <span className="row-actions">
                <a href={`/api/backups/${b.name}`} download>Download</a>
                {b.cards !== null && <button onClick={() => { setAsking(b.name); setProblem('') }}>Go back to this</button>}
              </span>
            )}
          </li>
        ))}
      </ul>
    </>
  )
}

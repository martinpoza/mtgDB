import { useState, type FormEvent } from 'react'
import { api, type Access, type Session } from './api'
import { useLoad } from './useLoad'

export function PhonePanel() {
  const { data: session, error } = useLoad<Session>('/session')
  if (error) return <p className="error" role="alert">{error}</p>
  if (!session) return null
  return session.local ? <OnPc /> : (
    <>
      <p className="hint">This device is signed in. To change the password, open mtgDB on your PC.</p>
      <div className="deck-actions">
        <button className="flush" onClick={() => api('/session', 'DELETE').finally(() => location.reload())}>Sign out on this device</button>
      </div>
    </>
  )
}

function OnPc() {
  const { data, error, send } = useLoad<Access>('/access')
  const [password, setPassword] = useState('')
  const [changing, setChanging] = useState(false)
  if (!data) return error ? <p className="error" role="alert">{error}</p> : null

  async function save(event: FormEvent) {
    event.preventDefault()
    if (await send('/access/password', 'PUT', { password })) {
      setPassword('')
      setChanging(false)
    }
  }

  return (
    <>
      <p className="hint">Your collection stays on this PC, so the PC has to be on with mtgDB open. Your phone reaches it through
        Tailscale, a private connection between your own devices that is free for personal use.</p>
      <ol className="steps">
        <li><h3>Choose a password</h3>
          {data.password_set && !changing ? (
            <div className="deck-actions">
              <span className="success">There is a password.</span>
              <button onClick={() => setChanging(true)}>Change it</button>
              <button className="danger" onClick={() => send('/access/password', 'DELETE')}>Remove it and close access</button>
            </div>
          ) : (
            <form className="narrow" onSubmit={save}>
              <label>At least 8 characters. Other devices ask for it once.
                <input type="password" autoComplete="new-password" required minLength={8} maxLength={200} value={password}
                  onChange={(e) => setPassword(e.target.value)} />
              </label>
              {changing && <p className="hint">Every device will have to sign in again.</p>}
              <div className="deck-actions"><button className="primary">Save password</button>
                {changing && <button type="button" onClick={() => setChanging(false)}>Cancel</button>}</div>
            </form>
          )}
          {error && <p className="error" role="alert">{error}</p>}
        </li>
        <li><h3>Install Tailscale</h3>
          <p>On this PC and on your phone, from <a href="https://tailscale.com/download" target="_blank" rel="noreferrer">tailscale.com/download</a>.
            Sign in with the same account on both.</p></li>
        <li><h3>Connect mtgDB</h3>
          <p>On this PC, run this once in a terminal. The first time it gives you a link to allow it.</p>
          <code>tailscale serve --bg {location.port || 80}</code>
          <p>It answers with an address that ends in .ts.net. Only your own devices can open it.</p></li>
        <li><h3>Open it on your phone</h3>
          <p>Go to that address, write the password, and choose “Add to home screen” in the menu of the browser.</p></li>
      </ol>
      {!!data.devices.length && (
        <>
          <h3>Devices signed in</h3>
          <ul className="rows">
            {data.devices.map((d) => (
              <li key={d.id}><span className="row-name">{d.device}
                <small>Since {new Date(`${d.created_at.replace(' ', 'T')}Z`).toLocaleString(undefined, { dateStyle: 'long', timeStyle: 'short' })}</small></span>
                <button className="quiet" onClick={() => send(`/access/devices/${d.id}`, 'DELETE')}>Sign out</button></li>
            ))}
          </ul>
        </>
      )}
    </>
  )
}

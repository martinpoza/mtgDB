import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { api, plural, type Access, type Phone, type Session } from './api'
import { Dialog } from './Dialog'
import { useLoad } from './useLoad'

const CHECK = 4000 // ms between looks at the connection

export function PhonePanel({ onCards }: { onCards: () => void }) {
  const { data: session, error } = useLoad<Session>('/session')
  if (error) return <p className="error" role="alert">{error}</p>
  if (!session) return null
  return session.local ? <OnPc deck="" onCards={onCards} /> : (
    <>
      <p className="hint">This phone is ready. To scan, press Add cards and then Scan with the camera.</p>
      <div className="deck-actions">
        <button className="flush" onClick={() => api('/session', 'DELETE').finally(() => location.reload())}>Sign out on this device</button>
      </div>
    </>
  )
}

/** The same steps in a window, for the cards of one deck. */
export function PhoneDialog({ deck, onCards, onClose }: { deck: string; onCards: () => void; onClose: () => void }) {
  return (
    <Dialog title="Scan with your phone" onClose={onClose}>
      <div className="panel"><OnPc deck={deck} onCards={onCards} /></div>
    </Dialog>
  )
}

function OnPc({ deck, onCards }: { deck: string; onCards: () => void }) {
  const { data: access, error, send } = useLoad<Access>('/access')
  const [phone, setPhone] = useState<Phone | null>(null)
  const [lost, setLost] = useState('')
  const [added, setAdded] = useState(0)
  const cards = useRef<number | null>(null)
  const changed = useRef(onCards)
  changed.current = onCards

  // Follows the connection, and shows here the cards that the phone adds.
  useEffect(() => {
    let closed = false
    let timer = 0
    async function check() {
      try {
        const now = await api<Phone>(`/phone?deck=${encodeURIComponent(deck)}`)
        if (closed) return
        setPhone(now)
        setLost('')
        const more = now.cards - (cards.current ?? now.cards)
        cards.current = now.cards
        if (more) changed.current()
        if (more > 0) setAdded((n) => n + more)
      } catch (e) {
        if (!closed) setLost((e as Error).message)
      }
      if (!closed) timer = window.setTimeout(check, CHECK)
    }
    check()
    return () => { closed = true; clearTimeout(timer) }
  }, [deck])

  const problem = error || lost
  if (!access || !phone) return problem ? <p className="error" role="alert">{problem}</p> : <p className="hint">Looking for your phone…</p>
  const online = phone.phones.find((p) => p.online)

  return (
    <>
      {access.password_set && phone.address && phone.code ? (
        <>
          <div className="phone-scan">
            <ol className="steps">
              <li><h3>Open Tailscale on your phone</h3>
                <p>Turn its switch on.</p>
                <p role="status" className={online ? 'success' : 'lit'}>{online ? `${online.name} is connected.` : 'Your phone is not connected yet.'}</p></li>
              <li><h3>Point its camera at this code</h3>
                <p>Tap the link that appears. The scanner opens{deck ? `, ready for ${deck}` : ''}.</p></li>
              <li><h3>Show your cards, one by one</h3>
                <p>When you finish, press <b>Add cards</b> at the end of the list on the phone.</p></li>
            </ol>
            <img src={phone.code} alt="Code that opens the scanner on your phone" />
          </div>
          {added > 0 && <p className="success" role="status">{plural(added, 'new card')} in your collection.</p>}
          <details>
            <summary>First time with this phone?</summary>
            <ol className="steps">
              <li><p>Install <b>Tailscale</b> from the phone’s app store. It is free.</p></li>
              <li><p>Sign in with the same account as on this PC, and allow the connection.</p></li>
              <li><p>Follow the three steps above. The phone asks for your mtgDB password only once.</p></li>
            </ol>
          </details>
          <details>
            <summary>Password and devices</summary>
            <p className="hint">Leave this PC on, with mtgDB open, while you scan. Without the code, open this address on the phone:</p>
            <code>{phone.address}</code>
            <Password access={access} send={send} />
            <Devices access={access} send={send} />
          </details>
        </>
      ) : (
        <>
          <p className="hint">Set it up once, in about ten minutes. After that, your phone’s camera opens the scanner. It is free.</p>
          <ol className="steps">
            <Step done={access.password_set} title="Choose a password">
              <Password access={access} send={send} />
            </Step>
            <Step done={phone.running} title="Install Tailscale on this PC">
              {phone.installed ? <p>It is installed. Open it and sign in.</p> : (
                <p>Get it from <a href="https://tailscale.com/download" target="_blank" rel="noreferrer">tailscale.com/download</a>, open it and
                  create a free account. It connects your phone to this PC privately.</p>
              )}
            </Step>
            <Step done={!!phone.phones.length} title="Install Tailscale on your phone">
              <p>It is in the phone’s app store. Sign in with the same account.</p>
            </Step>
            <Step done={!!phone.address} title="Connect them">
              <Connect ready={access.password_set && phone.running} />
            </Step>
          </ol>
          {!!access.devices.length && <Devices access={access} send={send} />}
        </>
      )}
      {problem && <p className="error" role="alert">{problem}</p>}
    </>
  )
}

/** One step of the setup. What it asks for goes away when it is done. */
function Step({ done, title, children }: { done: boolean; title: string; children: ReactNode }) {
  return <li><h3>{title}</h3>{done ? <p className="success">Done.</p> : children}</li>
}

function Connect({ ready }: { ready: boolean }) {
  const [link, setLink] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function connect() {
    setBusy(true)
    setError('')
    try {
      setLink((await api<{ link: string | null }>('/phone', 'POST')).link ?? '')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <p>{link ? <>Tailscale asks for your permission: <a href={link} target="_blank" rel="noreferrer">allow it on this page</a>, then press Connect again.</>
        : ready ? 'Only your own devices will be able to open mtgDB.' : 'First finish the password and Tailscale on this PC.'}</p>
      <div className="deck-actions"><button className="primary" disabled={!ready || busy} onClick={connect}>{busy ? 'Connecting…' : 'Connect'}</button></div>
      {error && <p className="error" role="alert">{error}</p>}
    </>
  )
}

type Send = (to: string, method: string, body?: unknown) => Promise<boolean>

function Password({ access, send }: { access: Access; send: Send }) {
  const [password, setPassword] = useState('')
  const [changing, setChanging] = useState(false)

  async function save(event: FormEvent) {
    event.preventDefault()
    if (await send('/access/password', 'PUT', { password })) {
      setPassword('')
      setChanging(false)
    }
  }

  if (access.password_set && !changing) {
    return (
      <div className="deck-actions">
        <button className="flush" onClick={() => setChanging(true)}>Change the password</button>
        <button className="danger" onClick={() => send('/access/password', 'DELETE')}>Remove it and close access</button>
      </div>
    )
  }
  return (
    <form className="narrow" onSubmit={save}>
      <label>At least 8 characters. Your phone asks for it once.
        <input type="password" autoComplete="new-password" required minLength={8} maxLength={200} value={password}
          onChange={(e) => setPassword(e.target.value)} />
      </label>
      {changing && <p className="hint">Every device will have to sign in again.</p>}
      <div className="deck-actions"><button className="primary">Save password</button>
        {changing && <button type="button" onClick={() => setChanging(false)}>Cancel</button>}</div>
    </form>
  )
}

function Devices({ access, send }: { access: Access; send: Send }) {
  if (!access.devices.length) return null
  return (
    <>
      <h3>Devices signed in</h3>
      <ul className="rows">
        {access.devices.map((d) => (
          <li key={d.id}><span className="row-name">{d.device}
            <small>Since {new Date(`${d.created_at.replace(' ', 'T')}Z`).toLocaleString(undefined, { dateStyle: 'long', timeStyle: 'short' })}</small></span>
            <button className="quiet" onClick={() => send(`/access/devices/${d.id}`, 'DELETE')}>Sign out</button></li>
        ))}
      </ul>
    </>
  )
}

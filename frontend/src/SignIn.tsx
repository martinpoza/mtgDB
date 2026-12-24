import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { api, SIGNED_OUT, type Session } from './api'

function device() {
  const agent = navigator.userAgent
  const kind = /iPhone|iPad/.exec(agent)?.[0] ?? (/Android/.test(agent) ? 'Android' : /Mac/.test(agent) ? 'Mac' : /Windows/.test(agent) ? 'Windows' : 'Device')
  const browser = /Edg/.test(agent) ? 'Edge' : /Firefox|FxiOS/.test(agent) ? 'Firefox' : /Chrome|CriOS/.test(agent) ? 'Chrome' : /Safari/.test(agent) ? 'Safari' : ''
  return browser ? `${kind}, ${browser}` : kind
}

/** Asks for the password when mtgDB is opened from another device. */
export function SignIn({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [failed, setFailed] = useState(false)
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    // If this fails, the app itself explains what is wrong.
    const check = () => api<Session>('/session').then(setSession).catch(() => setFailed(true))
    check()
    addEventListener(SIGNED_OUT, check)
    return () => removeEventListener(SIGNED_OUT, check)
  }, [])

  if (failed || session?.signed_in) return children
  if (!session) return null

  async function enter(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    try {
      await api('/session', 'POST', { password, device: device() })
      setPassword('')
      setError('')
      setSession({ ...session!, signed_in: true })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="sign-in">
      <h1>mtgDB</h1>
      {session.password_set ? (
        <form onSubmit={enter}>
          <label>Password
            <input type="password" autoFocus autoComplete="current-password" required value={password}
              onChange={(e) => setPassword(e.target.value)} />
          </label>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="primary" disabled={busy}>Open my collection</button>
        </form>
      ) : <p>To use mtgDB on this device, first choose a password on your PC, in “On your phone”.</p>}
    </main>
  )
}

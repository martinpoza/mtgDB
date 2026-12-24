import { useCallback, useEffect, useState } from 'react'
import { api } from './api'

/** Data from the server, asked again when the path or the version changes. */
export function useLoad<T>(path: string, version = 0) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let current = true
    api<T>(path).then((d) => { if (current) { setData(d); setError('') } })
      .catch((e) => current && setError(e.message))
    return () => { current = false }
  }, [path, version])

  /** Sends a change whose answer is the new data. */
  const send = useCallback(async (to: string, method: string, body?: unknown) => {
    try {
      const next = await api<T>(to, method, body)
      setData(next)
      setError('')
      return true
    } catch (e) {
      setError((e as Error).message)
      return false
    }
  }, [])
  return { data, error, send }
}

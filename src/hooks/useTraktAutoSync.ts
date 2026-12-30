import { useEffect, useRef } from 'react'
import { getTraktConnection, syncTraktForUser } from '../services/traktService'

const SYNC_INTERVAL_MS = 30 * 60 * 1000

export function useTraktAutoSync(userId: string | null) {
  const runningRef = useRef(false)

  useEffect(() => {
    if (!userId) return

    const maybeSync = async () => {
      if (runningRef.current) return
      runningRef.current = true
      try {
        const conn = await getTraktConnection(userId)
        if (!conn) return
        const last = conn.last_synced_at ? new Date(conn.last_synced_at).getTime() : 0
        if (Date.now() - last < SYNC_INTERVAL_MS) return
        await syncTraktForUser(userId)
      } catch {
        // silent background sync failure
      } finally {
        runningRef.current = false
      }
    }

    void maybeSync()
    const id = window.setInterval(() => { void maybeSync() }, SYNC_INTERVAL_MS)
    return () => window.clearInterval(id)
  }, [userId])
}

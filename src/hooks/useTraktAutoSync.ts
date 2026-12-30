import { useEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'
import { getTraktConnection, syncTraktForUser } from '../services/traktService'

// 3 users only, Trakt allows ~1000 req/5min per user — frequent checks are fine.
const SYNC_INTERVAL_MS = 2 * 60 * 1000
const MIN_SYNC_GAP_MS = 60 * 1000

export function useTraktAutoSync(userId: string | null) {
  const runningRef = useRef(false)
  const location = useLocation()

  useEffect(() => {
    if (!userId) return

    const maybeSync = async (forceGapMs = MIN_SYNC_GAP_MS) => {
      if (runningRef.current) return
      runningRef.current = true
      try {
        const conn = await getTraktConnection(userId)
        if (!conn) return
        const last = conn.last_synced_at ? new Date(conn.last_synced_at).getTime() : 0
        if (Date.now() - last < forceGapMs) return
        await syncTraktForUser(userId)
      } catch {
        // silent background sync failure
      } finally {
        runningRef.current = false
      }
    }

    void maybeSync()
    const id = window.setInterval(() => { void maybeSync() }, SYNC_INTERVAL_MS)

    const onVisible = () => {
      if (document.visibilityState === 'visible') void maybeSync()
    }
    document.addEventListener('visibilitychange', onVisible)

    return () => {
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [userId])

  // Also refresh when opening pages where fresh watch state matters.
  useEffect(() => {
    if (!userId) return
    const isRelevant =
      location.pathname === '/Statistics' ||
      /^\/(movie|tv)\/\d+/.test(location.pathname) ||
      location.pathname === '/TraktSync'
    if (!isRelevant) return

    let cancelled = false
    const run = async () => {
      if (runningRef.current) return
      runningRef.current = true
      try {
        const conn = await getTraktConnection(userId)
        if (!conn || cancelled) return
        const last = conn.last_synced_at ? new Date(conn.last_synced_at).getTime() : 0
        if (Date.now() - last < MIN_SYNC_GAP_MS) return
        await syncTraktForUser(userId)
      } catch {
        // silent
      } finally {
        runningRef.current = false
      }
    }
    void run()
    return () => { cancelled = true }
  }, [userId, location.pathname])
}

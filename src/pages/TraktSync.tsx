import React, { useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { CheckCircle2, CircleAlert, ExternalLink, Loader2, RefreshCw, Unplug } from 'lucide-react'
import { supabase } from '../services/supabaseClient'
import { usePageTitle } from '../hooks/usePageTitle'
import { useAuthStore } from '../stores/useAuthStore'
import { TRAKT_CLIENT_ID } from '../config'
import {
  TRAKT_REDIRECT_URI,
  disconnectTrakt,
  exchangeTraktCodeForToken,
  fetchTraktSettings,
  getTraktAuthorizeUrl,
  getTraktConnection,
  makeTraktPkce,
  syncTraktForUser,
  type TraktSyncResult,
  type TraktTokenRow,
} from '../services/traktService'

const TraktSync: React.FC = () => {
  usePageTitle('Track1st - Trakt Sync')
  const navigate = useNavigate()
  const location = useLocation()
  const user = useAuthStore((state) => state.user)
  const [loading, setLoading] = useState(true)
  const [connecting, setConnecting] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [disconnecting, setDisconnecting] = useState(false)
  const [connection, setConnection] = useState<TraktTokenRow | null>(null)
  const [message, setMessage] = useState<{ text: string; isError: boolean } | null>(null)
  const [syncResult, setSyncResult] = useState<TraktSyncResult | null>(null)

  const hasClientId = !!TRAKT_CLIENT_ID

  const loadConnection = async (userId: string) => {
    const row = await getTraktConnection(userId)
    setConnection(row)
  }

  useEffect(() => {
    const run = async () => {
      if (!user) return
      setLoading(true)
      try {
        await loadConnection(user.id)
      } catch (e: any) {
        setMessage({ text: e?.message || 'Failed to load Trakt connection.', isError: true })
      } finally {
        setLoading(false)
      }
    }
    void run()
  }, [user])

  // Handle OAuth callback (?code=...)
  useEffect(() => {
    const run = async () => {
      if (!user) return
      const params = new URLSearchParams(location.search)
      const code = params.get('code')
      const error = params.get('error')
      if (error) {
        setMessage({ text: `Trakt authorization failed: ${error}`, isError: true })
        navigate('/TraktSync', { replace: true })
        return
      }
      if (!code) return

      const verifier = sessionStorage.getItem('trakt_pkce_verifier')
      if (!verifier) {
        setMessage({ text: 'Missing PKCE verifier. Please try connecting again.', isError: true })
        navigate('/TraktSync', { replace: true })
        return
      }

      setConnecting(true)
      setMessage(null)
      try {
        const token = await exchangeTraktCodeForToken(code, verifier)
        const traktUsername = await fetchTraktSettings(token.access_token)
        const expiresAt = token.expires_in ? new Date(Date.now() + Number(token.expires_in) * 1000).toISOString() : null

        const { error: upsertError } = await supabase.from('user_trakt_tokens').upsert({
          user_id: user.id,
          access_token: token.access_token,
          refresh_token: token.refresh_token,
          expires_at: expiresAt,
          token_type: token.token_type ?? 'Bearer',
          scope: token.scope ?? null,
          trakt_username: traktUsername,
          updated_at: new Date().toISOString(),
          last_sync_error: null,
        }, { onConflict: 'user_id' })

        if (upsertError) throw upsertError
        sessionStorage.removeItem('trakt_pkce_verifier')
        await loadConnection(user.id)
        setMessage({ text: `Connected to Trakt${traktUsername ? ` as ${traktUsername}` : ''}.`, isError: false })
      } catch (e: any) {
        setMessage({ text: e?.message || 'Failed to connect Trakt.', isError: true })
      } finally {
        setConnecting(false)
        navigate('/TraktSync', { replace: true })
      }
    }
    void run()
  }, [user, location.search, navigate])

  const handleConnect = async () => {
    if (!hasClientId) {
      setMessage({ text: 'Missing VITE_TRAKT_CLIENT_ID. Add it to your .env and redeploy.', isError: true })
      return
    }
    setConnecting(true)
    setMessage(null)
    try {
      const { verifier, challenge } = await makeTraktPkce()
      sessionStorage.setItem('trakt_pkce_verifier', verifier)
      window.location.href = getTraktAuthorizeUrl(challenge)
    } catch (e: any) {
      setConnecting(false)
      setMessage({ text: e?.message || 'Failed to start Trakt authorization.', isError: true })
    }
  }

  const handleSync = async () => {
    if (!user) return
    setSyncing(true)
    setMessage(null)
    setSyncResult(null)
    try {
      const result = await syncTraktForUser(user.id)
      setSyncResult(result)
      await loadConnection(user.id)
      setMessage({ text: `Sync complete. Fetched ${result.totalFetched} Trakt history items.`, isError: false })
    } catch (e: any) {
      setMessage({ text: e?.message || 'Sync failed.', isError: true })
      try { await loadConnection(user.id) } catch { /* ignore */ }
    } finally {
      setSyncing(false)
    }
  }

  const handleDisconnect = async () => {
    if (!user) return
    setDisconnecting(true)
    setMessage(null)
    try {
      await disconnectTrakt(user.id)
      setConnection(null)
      setSyncResult(null)
      setMessage({ text: 'Trakt disconnected.', isError: false })
    } catch (e: any) {
      setMessage({ text: e?.message || 'Failed to disconnect.', isError: true })
    } finally {
      setDisconnecting(false)
    }
  }

  const lastSyncedLabel = useMemo(() => {
    if (!connection?.last_synced_at) return 'Never'
    return new Date(connection.last_synced_at).toLocaleString()
  }, [connection?.last_synced_at])

  return (
    <div className="page-container" style={{ maxWidth: 900, margin: '0 auto', padding: '24px 16px', minHeight: 'calc(100dvh - 120px)' }}>
      <h1 className="page-title">Trakt.tv Sync</h1>
      <p style={{ opacity: 0.8, marginBottom: 16 }}>
        Connect Trakt to pull watched history (from Stremio scrobbling) into Track1st. Browser-direct and idempotent.
      </p>

      {message && (
        <div className={`settings-inline-feedback${message.isError ? ' settings-inline-feedback--error' : ''}`} style={{ marginBottom: 16 }}>
          {message.isError ? <CircleAlert size={14} /> : <CheckCircle2 size={14} />}
          <span>{message.text}</span>
        </div>
      )}

      <div className="settings-panel">
        <div className="settings-panel__header">
          <div>
            <h2 className="settings-panel__title">Connection</h2>
            <p className="settings-panel__desc">Uses Trakt PKCE (no client secret). Redirect URI: <code>{TRAKT_REDIRECT_URI}</code></p>
          </div>
        </div>

        {loading ? (
          <p><Loader2 className="lucide-spin" size={16} /> Loading...</p>
        ) : connection ? (
          <div style={{ display: 'grid', gap: 12 }}>
            <div><strong>Status:</strong> Connected{connection.trakt_username ? ` as ${connection.trakt_username}` : ''}</div>
            <div><strong>Last sync:</strong> {lastSyncedLabel}</div>
            <div><strong>Last status:</strong> {connection.last_sync_status || '—'}</div>
            {connection.last_sync_error && <div style={{ color: '#ff9b9b' }}><strong>Last error:</strong> {connection.last_sync_error}</div>}

            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 8 }}>
              <button className="settings-btn settings-btn--primary" type="button" onClick={handleSync} disabled={syncing || disconnecting}>
                {syncing ? <><Loader2 className="lucide-spin" size={16} /> Syncing...</> : <><RefreshCw size={16} /> Sync now</>}
              </button>
              <button className="settings-btn settings-btn--secondary" type="button" onClick={handleDisconnect} disabled={syncing || disconnecting}>
                {disconnecting ? <><Loader2 className="lucide-spin" size={16} /> Disconnecting...</> : <><Unplug size={16} /> Disconnect</>}
              </button>
            </div>
          </div>
        ) : (
          <div style={{ display: 'grid', gap: 12 }}>
            <div><strong>Status:</strong> Not connected</div>
            {!hasClientId && (
              <div style={{ color: '#ffcc88' }}>
                Missing <code>VITE_TRAKT_CLIENT_ID</code>. Create a Trakt API app and set this env var.
              </div>
            )}
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 8 }}>
              <button className="settings-btn settings-btn--primary" type="button" onClick={handleConnect} disabled={connecting || !hasClientId}>
                {connecting ? <><Loader2 className="lucide-spin" size={16} /> Connecting...</> : <><ExternalLink size={16} /> Connect Trakt</>}
              </button>
            </div>
          </div>
        )}
      </div>

      {syncResult && (
        <div className="settings-panel" style={{ marginTop: 16 }}>
          <div className="settings-panel__header">
            <div>
              <h2 className="settings-panel__title">Last Sync Result</h2>
              <p className="settings-panel__desc">Pulled from Trakt history and upserted into Track1st.</p>
            </div>
          </div>
          <div style={{ display: 'grid', gap: 6 }}>
            <div>History items fetched: <strong>{syncResult.totalFetched}</strong></div>
            <div>Movies marked completed: <strong>{syncResult.moviesMarked}</strong></div>
            <div>Episodes upserted: <strong>{syncResult.episodesMarked}</strong></div>
            <div>New watchlist entries created: <strong>{syncResult.createdEntries}</strong></div>
            <div>Skipped: <strong>{syncResult.skipped}</strong></div>
            {syncResult.errors.length > 0 && <div style={{ color: '#ff9b9b' }}>Errors: {syncResult.errors.join(' | ')}</div>}
          </div>
        </div>
      )}

      <div className="settings-panel" style={{ marginTop: 16 }}>
        <div className="settings-panel__header">
          <div>
            <h2 className="settings-panel__title">Notes</h2>
          </div>
        </div>
        <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.6, opacity: 0.9 }}>
          <li>Use Trakt scrobbling in Stremio so your watches go to Trakt automatically.</li>
          <li>This sync is pull-only and idempotent: it won’t remove or duplicate watches you already tracked in Track1st.</li>
          <li>Auto-sync runs on app open, every ~2 minutes while open, on tab focus, and when opening detail/stats pages (with a 60s cooldown).</li>
          <li>Trakt import/export JSON is available in Settings → Data &amp; Cache (“Export for Trakt.tv”).</li>
          <li>In your Trakt API app, set redirect URI to <code>{TRAKT_REDIRECT_URI}</code>.</li>
        </ul>
      </div>
    </div>
  )
}

export default TraktSync

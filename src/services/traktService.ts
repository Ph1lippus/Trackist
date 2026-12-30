import { supabase } from './supabaseClient'
import { TRAKT_CLIENT_ID } from '../config'

export type TraktTokenRow = {
  user_id: string
  access_token: string
  refresh_token: string
  expires_at: string | null
  trakt_username: string | null
  last_synced_at: string | null
  last_sync_status: string | null
  last_sync_error: string | null
}

export type TraktSyncResult = {
  moviesMarked: number
  episodesMarked: number
  createdEntries: number
  skipped: number
  totalFetched: number
  errors: string[]
}

const TRAKT_API = 'https://api.trakt.tv'
export const TRAKT_REDIRECT_URI = typeof window !== 'undefined'
  ? `${window.location.origin}/Settings/trakt`
  : 'https://track1st.vercel.app/Settings/trakt'

function base64UrlEncode(bytes: Uint8Array) {
  let str = ''
  for (const b of bytes) str += String.fromCharCode(b)
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

async function sha256(input: string) {
  const data = new TextEncoder().encode(input)
  const hash = await crypto.subtle.digest('SHA-256', data)
  return new Uint8Array(hash)
}

function randomString(length = 96) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~'
  const bytes = new Uint8Array(length)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => chars[b % chars.length]).join('')
}

export async function makeTraktPkce() {
  const verifier = randomString(96)
  const challenge = base64UrlEncode(await sha256(verifier))
  return { verifier, challenge }
}

export function getTraktAuthorizeUrl(challenge: string) {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: TRAKT_CLIENT_ID,
    redirect_uri: TRAKT_REDIRECT_URI,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  })
  return `${TRAKT_API}/oauth/authorize?${params.toString()}`
}

async function traktFetch(path: string, accessToken: string) {
  const resp = await fetch(`${TRAKT_API}${path}`, {
    headers: {
      'Content-Type': 'application/json',
      'trakt-api-version': '2',
      'trakt-api-key': TRAKT_CLIENT_ID,
      Authorization: `Bearer ${accessToken}`,
    },
  })
  const text = await resp.text()
  let data: any = null
  try { data = text ? JSON.parse(text) : null } catch { data = text }
  if (!resp.ok) throw new Error(`Trakt API ${resp.status}: ${text}`)
  return { data, headers: resp.headers }
}

export async function exchangeTraktCodeForToken(code: string, verifier: string) {
  const resp = await fetch(`${TRAKT_API}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      code,
      client_id: TRAKT_CLIENT_ID,
      code_verifier: verifier,
      redirect_uri: TRAKT_REDIRECT_URI,
      grant_type: 'authorization_code',
    }),
  })
  console.log('Exchange resp status:', resp.status);
  const data = await resp.json().catch(() => ({}))
  console.log('Exchange data:', data);
  if (!resp.ok) throw new Error(data?.error_description || data?.error || `Token exchange failed (${resp.status})`)
  return data
}

async function refreshTraktAccessToken(refreshToken: string) {
  const resp = await fetch(`${TRAKT_API}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      refresh_token: refreshToken,
      client_id: TRAKT_CLIENT_ID,
      redirect_uri: TRAKT_REDIRECT_URI,
      grant_type: 'refresh_token',
    }),
  })
  console.log('Refresh resp status:', resp.status);
  const data = await resp.json().catch(() => ({}))
  console.log('Refresh data:', data);
  if (!resp.ok) throw new Error(data?.error_description || data?.error || `Token refresh failed (${resp.status})`)
  return data
}

export async function fetchTraktSettings(accessToken: string) {
  try {
    const { data } = await traktFetch('/users/settings', accessToken)
    return data?.user?.username ?? data?.username ?? null
  } catch {
    return null
  }
}

export async function getTraktConnection(userId: string) {
  const { data, error } = await supabase
    .from('user_trakt_tokens')
    .select('user_id, expires_at, trakt_username, last_synced_at, last_sync_status, last_sync_error, updated_at, access_token, refresh_token')
    .eq('user_id', userId)
    .maybeSingle()
  if (error) throw error
  return (data as TraktTokenRow) || null
}

async function getValidAccessToken(userId: string): Promise<{ accessToken: string; row: TraktTokenRow }> {
  const row = await getTraktConnection(userId)
  if (!row) throw new Error('Trakt is not connected.')

  const expiresAt = row.expires_at ? new Date(row.expires_at).getTime() : 0
  if (expiresAt && expiresAt > Date.now() + 60_000) {
    return { accessToken: row.access_token, row }
  }

  const refreshed = await refreshTraktAccessToken(row.refresh_token)
  const next = {
    access_token: refreshed.access_token,
    refresh_token: refreshed.refresh_token ?? row.refresh_token,
    expires_at: refreshed.expires_in ? new Date(Date.now() + Number(refreshed.expires_in) * 1000).toISOString() : row.expires_at,
    token_type: refreshed.token_type ?? 'Bearer',
    scope: refreshed.scope ?? null,
    updated_at: new Date().toISOString(),
    last_sync_error: null,
  }
  const { error: upErr } = await supabase.from('user_trakt_tokens').update(next).eq('user_id', userId)
  if (upErr) throw new Error(upErr.message)
  return { accessToken: next.access_token, row: { ...row, ...next } as TraktTokenRow }
}

async function fetchHistory(accessToken: string, startAt?: string | null) {
  const items: any[] = []
  for (let page = 1; page <= 20; page++) {
    const params = new URLSearchParams({ page: String(page), limit: '100' })
    if (startAt) params.set('start_at', startAt)
    console.log('Fetching history page:', page, 'params:', params.toString());
    const resp = await fetch(`${TRAKT_API}/sync/history?${params.toString()}`, {
      headers: {
        'Content-Type': 'application/json',
        'trakt-api-version': '2',
        'trakt-api-key': TRAKT_CLIENT_ID,
        Authorization: `Bearer ${accessToken}`,
      },
    })
    
    const text = await resp.text()
    let data: any = null
    try {
        data = JSON.parse(text)
        console.log('Parsed data length:', Array.isArray(data) ? data.length : 'not array');
    } catch {
        console.error('Failed to parse history JSON');
        data = text
    }

    if (!resp.ok) throw new Error(`Trakt API ${resp.status}: ${text}`)
    
    const batch = Array.isArray(data) ? data : []
    items.push(...batch)
    const pageCount = Number(resp.headers.get('x-pagination-page-count') || '1')
    if (page >= pageCount || batch.length === 0) break
  }
  return items
}

async function ensureWatchlistEntry(userId: string, mediaType: 'movie' | 'tv', tmdbId: number, title?: string, watchedAt?: string) {
  const { data: existing, error: findError } = await supabase
    .from('watchlist')
    .select('id, media_type, tmdb_id, status, title')
    .eq('user_id', userId)
    .eq('media_type', mediaType)
    .eq('tmdb_id', tmdbId)
    .maybeSingle()
  if (findError) throw new Error(findError.message)
  if (existing) return { entry: existing, created: false }

  const payload: any = {
    user_id: userId,
    media_type: mediaType,
    tmdb_id: tmdbId,
    title: (title || `${mediaType}-${tmdbId}`).trim(),
    status: mediaType === 'movie' ? 'completed' : 'watching',
  }
  if (mediaType === 'movie') {
    const ts = watchedAt || new Date().toISOString()
    payload.completed_at = ts
    payload.last_watched_at = ts
  }

  const { data: inserted, error: insertError } = await supabase
    .from('watchlist')
    .insert(payload)
    .select('id, media_type, tmdb_id, status, title')
    .single()

  if (insertError) {
    const { data: again, error: againErr } = await supabase
      .from('watchlist')
      .select('id, media_type, tmdb_id, status, title')
      .eq('user_id', userId)
      .eq('media_type', mediaType)
      .eq('tmdb_id', tmdbId)
      .maybeSingle()
    if (againErr || !again) throw new Error(insertError.message)
    return { entry: again, created: false }
  }
  return { entry: inserted, created: true }
}

async function markMovieCompleted(userId: string, entry: any, watchedAt?: string) {
  if (entry.status === 'completed') return false
  const { error } = await supabase
    .from('watchlist')
    .update({
      status: 'completed',
      completed_at: watchedAt || new Date().toISOString(),
      last_watched_at: watchedAt || new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', entry.id)
    .eq('user_id', userId)
  if (error) throw new Error(error.message)
  return true
}

async function upsertEpisode(watchlistId: string, ep: { season: number; number: number; title?: string; tmdb_id?: number }) {
  const { error } = await supabase.rpc('_upsert_watched_episode', {
    p_watchlist_id: watchlistId,
    p_episode: {
      season_number: ep.season,
      episode_number: ep.number,
      title: ep.title ?? null,
      tmdb_episode_id: ep.tmdb_id ? String(ep.tmdb_id) : null,
    },
  })
  if (error) throw new Error(error.message)
}

export async function syncTraktForUser(userId: string): Promise<TraktSyncResult> {
  console.log('Starting Trakt sync for user:', userId);
  const { accessToken, row } = await getValidAccessToken(userId)
  console.log('Access token valid, fetching history');

  let startAt: string | null = null
  if (row.last_synced_at) {
    // Force a full re-sync for now to ensure we capture missed updates
    // const d = new Date(row.last_synced_at)
    // d.setMinutes(d.getMinutes() - 10)
    // startAt = d.toISOString()
    startAt = null; 
  }
  console.log('Syncing since:', startAt || 'beginning of time');

  const history = await fetchHistory(accessToken, startAt)
  console.log('Fetched history items:', history.length);

  let moviesMarked = 0
  let episodesMarked = 0
  let createdEntries = 0
  let skipped = 0
  const errors: string[] = []
  const entryCache = new Map<string, any>()

  for (const item of history) {
    try {
      if (item.type === 'movie') {
        const tmdbId = item.movie?.ids?.tmdb
        if (!tmdbId) { skipped++; continue }
        const key = `movie:${tmdbId}`
        let entry = entryCache.get(key)
        if (!entry) {
          const res = await ensureWatchlistEntry(userId, 'movie', tmdbId, item.movie?.title, item.watched_at)
          entry = res.entry
          if (res.created) createdEntries++
          entryCache.set(key, entry)
        }
        const changed = await markMovieCompleted(userId, entry, item.watched_at)
        if (changed) moviesMarked++
      } else if (item.type === 'episode') {
        const showTmdbId = item.show?.ids?.tmdb
        const season = item.episode?.season
        const number = item.episode?.number
        if (!showTmdbId || typeof season !== 'number' || typeof number !== 'number') { skipped++; continue }
        const key = `tv:${showTmdbId}`
        let entry = entryCache.get(key)
        if (!entry) {
          const res = await ensureWatchlistEntry(userId, 'tv', showTmdbId, item.show?.title)
          entry = res.entry
          if (res.created) createdEntries++
          if (!res.created && entry.status === 'planning') {
            await supabase.from('watchlist').update({ status: 'watching', updated_at: new Date().toISOString() }).eq('id', entry.id).eq('user_id', userId)
            entry.status = 'watching'
          }
          entryCache.set(key, entry)
        }
        await upsertEpisode(entry.id, {
          season,
          number,
          title: item.episode?.title,
          tmdb_id: item.episode?.ids?.tmdb,
        })
        // Invalidate cache or force refresh for the show
        await invalidateUserCache()
        episodesMarked++
      } else {
        skipped++
      }
    } catch (e: any) {
      console.error('Error processing history item:', e);
      errors.push(String(e?.message ?? e))
      if (errors.length >= 10) break
    }
  }

  await supabase.from('user_trakt_tokens').update({
    last_synced_at: new Date().toISOString(),
    last_sync_status: errors.length ? 'partial' : 'ok',
    last_sync_error: errors.length ? errors.slice(0, 3).join(' | ') : null,
    updated_at: new Date().toISOString(),
  }).eq('user_id', userId)

  return { moviesMarked, episodesMarked, createdEntries, skipped, totalFetched: history.length, errors: errors.slice(0, 5) }
}

export async function disconnectTrakt(userId: string) {
  const { error } = await supabase.from('user_trakt_tokens').delete().eq('user_id', userId)
  if (error) throw error
}

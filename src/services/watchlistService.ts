import { supabase } from './supabaseClient'
import { getTVDetails, getTVSeasonDetails } from './tmdbService'
import { invalidateUserCache } from './cacheService'
import { getReleaseIndex, getShowAirSchedule, isEpisodeAired } from './tvmazeService'

import type { WatchlistItem } from '../types'

/** Map with bounded concurrency so a large watchlist can't burst the TMDB proxy. */

const mapWithConcurrency = async <T, R>(
    values: T[],
    worker: (value: T) => Promise<R>,
    concurrency: number = 4,
): Promise<R[]> => {
    const results: R[] = new Array(values.length)
    let workers: Promise<void>[] = []

    const runWorker = async (index: number, value: T): Promise<void> => {
        results[index] = await worker(value)
    }

    for (let i = 0; i < values.length; i++) {
        workers.push(runWorker(i, values[i]))
        if (workers.length >= concurrency) {
            await Promise.all(workers)
            workers = []
        }
    }
    if (workers.length > 0) {
        await Promise.all(workers)
    }

    return results
}

/** Retry a TMDB-fetching call with a small backoff so transient proxy failures don't silently drop progress updates. */

const withRetry = async <T>(
    fn: () => Promise<T>,
    retries = 2,
    backoffMs = 800,
): Promise<T> => {
    let lastError: unknown
    for (let attempt = 0; attempt < retries; attempt++) {
        try {
            return await fn()
        } catch (error) {
            lastError = error
            await new Promise(resolve => setTimeout(resolve, backoffMs * (attempt + 1)))
        }
    }
    throw lastError
}

export interface FixProgress {
    total: number
    processed: number
    fixed: number
    errors: number
    currentShow?: string
    errorDetails: string[]
}

/**
 * Get the current season from the last watched episode across all seasons.
 * This ensures current_season reflects where the user actually is in the show.
 */
export const getCurrentSeasonFromWatchedEpisodes = async (watchlistId: string): Promise<number> => {
    const { season } = await getCurrentSeasonAndEpisodeFromWatched(watchlistId)
    return season
}

/**
 * Get the current season and episode from the last watched episode across all seasons.
 * This ensures current_season and current_episode reflect where the user actually is
 * in the show, based on the actual episode numbers — not a count of watched episodes.
 */
export const getCurrentSeasonAndEpisodeFromWatched = async (watchlistId: string): Promise<{ season: number; episode: number }> => {
    // Fetch only the single highest (season, episode) row instead of every watched
    // episode. This is O(1) rows instead of loading the entire watch history.
    const { data, error } = await supabase
        .from('watchlist_episodes')
        .select('season_number, episode_number')
        .eq('watchlist_id', watchlistId)
        .order('season_number', { ascending: false })
        .order('episode_number', { ascending: false })
        .limit(1)

    if (error || !data || data.length === 0) {
        return { season: 1, episode: 0 }
    }

    return {
        season: data[0].season_number || 1,
        episode: data[0].episode_number || 0
    }
}

/**
 * Get the CURRENT (non-watched) episode count for a watchlist item.
 * This filters watchlist_episodes to only count entries where watched = true,
 * unlike getWatchedEpisodeCount which counts ALL rows in the table.
 */
export const getWatchedEpisodeCountFiltered = async (watchlistId: string): Promise<number> => {
    const { count, error } = await supabase
        .from('watchlist_episodes')
        .select('*', { count: 'exact', head: true })
        .eq('watchlist_id', watchlistId)
            if (error) {
        console.error('Failed to count watched episodes (filtered):', error)
        return 0
    }
    return count || 0
}

/**
 * Get the next episode to watch for a TV show.
 * Since watchlist_episodes only stores watched episodes, we determine
 * the next episode from the watchlist's current_season/current_episode
 * and fetch episode details from TMDB.
 */
export const getNextEpisodeToWatch = async (watchlistId: string, skipCache: boolean = false): Promise<{
    season_number: number
    episode_number: number
    title?: string
    still_path?: string
    overview?: string
    air_date?: string
    runtime?: number
    tmdb_episode_id?: number
} | null> => {
    try {
        // Get the watchlist item to find tmdb_id and cached next episode
        const { data: watchlistItem, error: itemError } = await supabase
            .from('watchlist')
            .select('tmdb_id, next_season_number, next_episode_number')
            .eq('id', watchlistId)
            .single()

        if (itemError || !watchlistItem || !watchlistItem.tmdb_id) return null

        // Fetch all watched episodes to build a set for skipping already-watched episodes
        const { data: watchlistEps } = await supabase
            .from('watchlist_episodes')
            .select('season_number, episode_number')
            .eq('watchlist_id', watchlistId)
        const watchedSet = new Set<string>()
        for (const ep of watchlistEps || []) {
            watchedSet.add(`${ep.season_number}-${ep.episode_number}`)
        }

        // Find the next episode from TMDB
        const details = await getTVDetails(watchlistItem.tmdb_id)
        const seasonNumbers = (details.seasons || [])
            .filter((s: { season_number: number }) => s.season_number > 0)
            .map((s: { season_number: number }) => s.season_number)

        // Determine the starting season based on actual watched episodes, not the potentially
        // stale current_season/current_episode from the watchlist item
        let maxWatchedSeason = 1
        let maxWatchedEpisode = 0
        for (const ep of watchlistEps || []) {
            if (ep.season_number > maxWatchedSeason || (ep.season_number === maxWatchedSeason && ep.episode_number > maxWatchedEpisode)) {
                maxWatchedSeason = ep.season_number
                maxWatchedEpisode = ep.episode_number
            }
        }
        const seasonToCheck = maxWatchedEpisode > 0 ? maxWatchedSeason : 1

        // TVmaze air times let us skip episodes that have an air date today but
        // haven't actually aired yet (TMDB only knows the calendar date).
        const releaseIndex = getReleaseIndex(await getShowAirSchedule(watchlistItem.tmdb_id))

        // If we have a cached next episode and we're not skipping cache, use it as the starting point
        // This avoids iterating through all seasons from the beginning
        // But skip cache when recalculating after episode removal to avoid returning the removed episode
        const cachedNextSeason = watchlistItem.next_season_number
        const cachedNextEpisode = watchlistItem.next_episode_number
        if (!skipCache && cachedNextSeason && cachedNextEpisode && cachedNextSeason >= seasonToCheck) {
            // Start from the cached next episode, but verify it's still valid
            const seasonData = await getTVSeasonDetails(watchlistItem.tmdb_id, cachedNextSeason)
            const episodes = seasonData.episodes || []
            const startEpisode = cachedNextEpisode

            for (const ep of episodes) {
                if (ep.episode_number < startEpisode) continue

                // Skip if this episode is already watched
                if (watchedSet.has(`${cachedNextSeason}-${ep.episode_number}`)) continue

                // Skip if not aired yet
                if (!isEpisodeAired(releaseIndex, cachedNextSeason, ep.episode_number, ep.air_date)) continue

                return {
                    season_number: cachedNextSeason,
                    episode_number: ep.episode_number,
                    title: ep.name,
                    still_path: ep.still_path ?? undefined,
                    overview: ep.overview,
                    air_date: ep.air_date,
                    runtime: ep.runtime,
                    tmdb_episode_id: ep.id
                }
            }
        }

        for (const seasonNum of seasonNumbers) {
            if (seasonNum < seasonToCheck) continue

            const seasonData = await getTVSeasonDetails(watchlistItem.tmdb_id, seasonNum)
            const episodes = seasonData.episodes || []

            // For the season where we left off, start from max watched episode + 1
            // For later seasons, start from episode 1
            const startEpisode = seasonNum === maxWatchedSeason && maxWatchedEpisode > 0 ? maxWatchedEpisode + 1 : 1

            for (const ep of episodes) {
                if (ep.episode_number < startEpisode) continue

                // Skip if this episode is already watched
                if (watchedSet.has(`${seasonNum}-${ep.episode_number}`)) continue

                // Skip if not aired yet
                if (!isEpisodeAired(releaseIndex, seasonNum, ep.episode_number, ep.air_date)) continue

                return {
                    season_number: seasonNum,
                    episode_number: ep.episode_number,
                    title: ep.name,
                    still_path: ep.still_path ?? undefined,
                    overview: ep.overview,
                    air_date: ep.air_date,
                    runtime: ep.runtime,
                    tmdb_episode_id: ep.id
                }
            }
        }

        return null
    } catch (err) {
        console.error(`Failed to get next episode for watchlist ${watchlistId}:`, err)
        return null
    }
}

/**
 * Save all episodes for a TV show to the watchlist_episodes table.
 * Called when a new show is added to the watchlist to pre-populate
 * all episodes so users can mark individual episodes as watched.
 */
export const saveAllEpisodesForShow = async (tmdbId: number, watchlistId: string): Promise<void> => {
    const details = await getTVDetails(tmdbId)
    const seasonNumbers = (details.seasons || [])
        .filter((s: { season_number: number }) => s.season_number > 0)
        .map((s: { season_number: number }) => s.season_number)

    // Fetch every season's episode list concurrently so the TMDB requests
    // don't serialize into N sequential round-trips. A failed season is logged
    // and skipped (empty episodes), matching the previous per-season behavior.
    const seasons = await Promise.all(
        seasonNumbers.map(async (season) => {
            try {
                const seasonData = await getTVSeasonDetails(tmdbId, season)
                return { season, episodes: seasonData.episodes || [] }
            } catch (err) {
                console.error(`Failed to save episodes for season ${season} of show ${tmdbId}:`, err)
                return { season, episodes: [] }
            }
        })
    )

    const batchSize = 100
    for (const { season, episodes } of seasons) {
        const episodeInserts = episodes.map((ep: { episode_number: number; id?: number; name?: string; still_path?: string | null; overview?: string; air_date?: string; runtime?: number }) => ({
            watchlist_id: watchlistId,
            season_number: season,
            episode_number: ep.episode_number,
            tmdb_episode_id: ep.id,
            title: ep.name,
            still_path: ep.still_path ?? undefined,
            overview: ep.overview,
            air_date: ep.air_date && ep.air_date.trim() !== '' ? ep.air_date : null,
            runtime: ep.runtime
        }))

        for (let i = 0; i < episodeInserts.length; i += batchSize) {
            const batch = episodeInserts.slice(i, i + batchSize)
            const attempt = async () => {
                const { error } = await supabase.from('watchlist_episodes').upsert(batch, {
                    onConflict: 'watchlist_id,season_number,episode_number'
                })
                if (error) throw error
            }
            try {
                await attempt()
            } catch (err) {
                console.error(`Failed to upsert episodes for season ${season} of show ${tmdbId} (batch ${i}), retrying:`, err)
                try {
                    await attempt()
                } catch (retryErr) {
                    console.error(`Retry failed for season ${season} of show ${tmdbId} (batch ${i}):`, retryErr)
                }
            }
        }
    }
}

const normalizeEpisodeScore = (value?: number | null): number | undefined => {
    if (typeof value !== 'number' || Number.isNaN(value) || value <= 0) return undefined
    return value
}

type WatchedEpisodeData = {
    season_number: number
    episode_number: number
    tmdb_episode_id?: number
    title?: string
    still_path?: string
    overview?: string
    vote_average?: number
    air_date?: string
    runtime?: number
}

/**
 * Count the number of RELEASED episodes across all seasons of a show.
 *
 * An episode is considered "released" only if it has an air_date that is today
 * or in the past. Episodes missing an air_date, or with a future air_date, are
 * NOT counted (the user cannot watch them yet).
 *
 * Optimization: seasons whose metadata air_date is in the future are skipped
 * entirely (0 released episodes) without fetching that season's episode list,
 * which avoids unnecessary TMDB calls for not-yet-started seasons.
 */
export const countReleasedEpisodesAcrossSeasons = async (tmdbId: number): Promise<number> => {
    const details = await getTVDetails(tmdbId)
    const releaseIndex = getReleaseIndex(await getShowAirSchedule(tmdbId))

    const seasonNumbers = (details.seasons || [])
        .filter((s: { season_number: number; episode_count?: number }) => {
            if (s.season_number <= 0) return false
            if (s.episode_count === 0) return false
            return true
        })
        .map((s: { season_number: number }) => s.season_number)

// Fetch every qualifying season concurrently so the TMDB requests don't
    // serialize. A failed season falls back to its episode_count estimate.
    const releasedCounts = await Promise.all(
        seasonNumbers.map(async (seasonNum) => {
            try {
                const seasonData = await getTVSeasonDetails(tmdbId, seasonNum)
                return seasonData.episodes?.filter((ep: { episode_number: number; air_date?: string }) => {
                    return isEpisodeAired(releaseIndex, seasonNum, ep.episode_number, ep.air_date)
                }).length || 0
            } catch {
                // If we fail to fetch a season, fall back to its episode_count estimate.
                const seasonMeta = details.seasons?.find((s: { season_number: number }) => s.season_number === seasonNum)
                return (seasonMeta as { episode_count?: number })?.episode_count || 0
            }
        })
    )

    return releasedCounts.reduce((sum, count) => sum + count, 0)
}

/**
 * Recalculate and persist all denormalized progress fields for a watchlist item.
 * Used after batch episode mutations to keep the watchlist row in sync.
 */
type NextEpisodeHint = { season_number: number; episode_number: number } | null

/**
 * Recalculate and persist all denormalized progress fields for a watchlist item.
 * Used after batch episode mutations to keep the watchlist row in sync.
 *
 * `nextEpisode` is an optional hint (already computed by the caller from cached
 * TMDB season data) for the next episode to watch. When provided we skip the
 * TMDB-heavy `getNextEpisodeToWatch` lookup entirely, which is what makes mark/
 * add/remove operations fast. When omitted we fall back to `getNextEpisodeToWatch`.
 */
    const recalculateWatchlistDenormalizedFields = async (
        watchlistId: string,
        nextEpisode?: NextEpisodeHint,
        skipNext: boolean = false
    ): Promise<void> => {
        const { season: newCurrentSeason, episode: newCurrentEpisode } =
            await getCurrentSeasonAndEpisodeFromWatched(watchlistId)

        const newWatchedCount = await getWatchedEpisodeCount(watchlistId)

        const updates: Record<string, unknown> = {
            updated_at: new Date().toISOString(),
            current_episode: newCurrentEpisode,
            current_season: newCurrentSeason,
            watched_episodes_count: newWatchedCount
        }

        if (!skipNext) {
            const nextEp = nextEpisode !== undefined
                ? nextEpisode
                : await getNextEpisodeToWatch(watchlistId, true)

            if (nextEp) {
                updates.next_season_number = nextEp.season_number
                updates.next_episode_number = nextEp.episode_number
            } else {
                updates.next_season_number = null
                updates.next_episode_number = null
            }
        }

        await supabase
            .from('watchlist')
            .update(updates)
            .eq('id', watchlistId)
    }

    /**
     * Recompute denormalized progress fields without a caller-provided next-episode
     * hint. Falls back to getNextEpisodeToWatch (TMDB) and is intended for the
     * non-blocking background sync after an episode removal.
     */
    export const recomputeDenormalizedFields = (watchlistId: string): Promise<void> =>
        recalculateWatchlistDenormalizedFields(watchlistId)

/**
 * Mark multiple episodes as watched with batched database writes.
 * Unwatched episodes are never inserted into watchlist_episodes.
 */
export const markEpisodesWatched = async (
    watchlistId: string,
    episodes: WatchedEpisodeData[],
    nextEpisode?: { season_number: number; episode_number: number } | null
): Promise<boolean> => {
    if (episodes.length === 0) return true

    const episodeRows = episodes.map(episode => ({
        watchlist_id: watchlistId,
        season_number: episode.season_number,
        episode_number: episode.episode_number,
        tmdb_episode_id: episode.tmdb_episode_id,
        title: episode.title,
        still_path: episode.still_path,
        overview: episode.overview,
        vote_average: normalizeEpisodeScore(episode.vote_average),
        air_date: episode.air_date,
        runtime: episode.runtime
    }))

    const { error } = await supabase
        .from('watchlist_episodes')
        .upsert(episodeRows, {
            onConflict: 'watchlist_id,season_number,episode_number'
        })

    if (error) {
        console.error('Failed to mark episodes as watched:', error)
        return false
    }

    await recalculateWatchlistDenormalizedFields(watchlistId, nextEpisode)
    await updateStatusToWatching(watchlistId)
    await invalidateUserCache()

    return true
}

/**
 * Mark multiple episodes as unwatched with one delete per affected season.
 * Unwatched episodes are removed rather than saved with a false flag.
 */
export const unmarkEpisodesWatched = async (
    watchlistId: string,
    episodes: Pick<WatchedEpisodeData, 'season_number' | 'episode_number'>[],
    nextEpisode?: { season_number: number; episode_number: number } | null,
    skipNext?: boolean
): Promise<boolean> => {
    if (episodes.length === 0) return true

    const episodesBySeason = new Map<number, number[]>()
    for (const episode of episodes) {
        const seasonEpisodes = episodesBySeason.get(episode.season_number) || []
        seasonEpisodes.push(episode.episode_number)
        episodesBySeason.set(episode.season_number, seasonEpisodes)
    }

    const results = await Promise.all(
        Array.from(episodesBySeason, ([seasonNumber, episodeNumbers]) =>
            supabase
                .from('watchlist_episodes')
                .delete()
                .eq('watchlist_id', watchlistId)
                .eq('season_number', seasonNumber)
                .in('episode_number', episodeNumbers)
        )
    )

    const failed = results.find(result => result.error)
    if (failed?.error) {
        console.error('Failed to unmark episodes:', failed.error)
        return false
    }

    await recalculateWatchlistDenormalizedFields(watchlistId, nextEpisode, skipNext)
    await invalidateUserCache()

    return true
}

/**
 * Mark an episode as watched by INSERTING it into watchlist_episodes.
 * If it already exists (unique constraint), this is a no-op.
 * Also updates the watchlist item's updated_at timestamp to reflect the change.
 * Recalculates current_episode based on the actual last watched episode number.
 */
export const markEpisodeWatched = async (
    watchlistId: string,
    seasonNumber: number,
    episodeNumber: number,
    episodeData: {
        tmdb_episode_id?: number
        title?: string
        still_path?: string
        overview?: string
        vote_average?: number
        air_date?: string
        runtime?: number
    },
    nextEpisode?: { season_number: number; episode_number: number } | null
): Promise<boolean> => {
    const { error } = await supabase
        .from('watchlist_episodes')
        .upsert({
            watchlist_id: watchlistId,
            season_number: seasonNumber,
            episode_number: episodeNumber,
            tmdb_episode_id: episodeData.tmdb_episode_id,
            title: episodeData.title,
            still_path: episodeData.still_path,
            overview: episodeData.overview,
            vote_average: normalizeEpisodeScore(episodeData.vote_average),
            air_date: episodeData.air_date,
            runtime: episodeData.runtime
        }, {
            onConflict: 'watchlist_id,season_number,episode_number'
        })

    if (error) {
        console.error('Failed to mark episode as watched:', error)
        return false
    }

    // Recalculate current_season and current_episode from actual watched episodes
    // Using the real episode number (not a count) ensures correct progress tracking
    // even when episodes are watched out of order
    const { season: newCurrentSeason, episode: newCurrentEpisode } =
        await getCurrentSeasonAndEpisodeFromWatched(watchlistId)

    // Get the new watched count for the denormalized column. The next episode is
    // taken from the caller-provided hint (computed from cached TMDB data) so we
    // avoid the TMDB-heavy getNextEpisodeToWatch on the hot path.
    const newWatchedCount = await getWatchedEpisodeCount(watchlistId)
    const nextEp = nextEpisode !== undefined
        ? nextEpisode
        : await getNextEpisodeToWatch(watchlistId)

    // Update the watchlist item's updated_at timestamp, current_episode, and current_season
    // current_episode is the actual episode number of the last watched episode in the current season
    const updates: Record<string, unknown> = {
        updated_at: new Date().toISOString(),
        current_episode: newCurrentEpisode,
        current_season: newCurrentSeason,
        watched_episodes_count: newWatchedCount
    }

    if (nextEp) {
        updates.next_season_number = nextEp.season_number
        updates.next_episode_number = nextEp.episode_number
    } else {
        updates.next_season_number = null
        updates.next_episode_number = null
    }

    await supabase
        .from('watchlist')
        .update(updates)
        .eq('id', watchlistId)

    // Update status from 'planning' to 'watching' when an episode is marked
    await updateStatusToWatching(watchlistId)

    // Invalidate cache to ensure the updated_at change is reflected
    await invalidateUserCache()

    return true
}

/**
 * Unmark an episode as watched by DELETING it from watchlist_episodes.
 * Also updates the watchlist item's updated_at timestamp to reflect the change.
 * Recalculates current_episode based on the actual last watched episode number.
 */
export const unmarkEpisodeWatched = async (
    watchlistId: string,
    seasonNumber: number,
    episodeNumber: number,
    nextEpisode?: { season_number: number; episode_number: number } | null
): Promise<boolean> => {
    // Delete the episode row since unwatched episodes are not stored in the table
    const { error } = await supabase
        .from('watchlist_episodes')
        .delete()
        .eq('watchlist_id', watchlistId)
        .eq('season_number', seasonNumber)
        .eq('episode_number', episodeNumber)

    if (error) {
        console.error('Failed to unmark episode:', error)
        return false
    }

    // Recalculate current_season and current_episode from actual watched episodes
    // Using the real episode number (not a count) ensures correct progress tracking
    // even when episodes are watched out of order
    const { season: newCurrentSeason, episode: newCurrentEpisode } =
        await getCurrentSeasonAndEpisodeFromWatched(watchlistId)

    // Get the new watched count for the denormalized column. The next episode is
    // taken from the caller-provided hint (computed from cached TMDB data) so we
    // avoid the TMDB-heavy getNextEpisodeToWatch on the hot path.
    const newWatchedCount = await getWatchedEpisodeCount(watchlistId)
    const nextEp = nextEpisode !== undefined
        ? nextEpisode
        : await getNextEpisodeToWatch(watchlistId, true)

    // Update the watchlist item's updated_at timestamp, current_episode, and current_season
    // current_episode is the actual episode number of the last watched episode in the current season
    const updates: Record<string, unknown> = {
        updated_at: new Date().toISOString(),
        current_episode: newCurrentEpisode,
        current_season: newCurrentSeason,
        watched_episodes_count: newWatchedCount
    }

    if (nextEp) {
        updates.next_season_number = nextEp.season_number
        updates.next_episode_number = nextEp.episode_number
    } else {
        updates.next_season_number = null
        updates.next_episode_number = null
    }

    await supabase
        .from('watchlist')
        .update(updates)
        .eq('id', watchlistId)

    // Invalidate cache to ensure the updated_at change is reflected
    await invalidateUserCache()

    return true
}

/**
 * Get all watched episodes for a watchlist item.
 * All rows in watchlist_episodes are watched episodes (unwatched ones are not stored).
 */
export const getWatchedEpisodes = async (watchlistId: string) => {
    const { data, error } = await supabase
        .from('watchlist_episodes')
        .select('*')
        .eq('watchlist_id', watchlistId)

    if (error) {
        console.error('Failed to fetch watched episodes:', error)
        return []
    }
    return data || []
}

/**
 * Remove all watched episodes for a TV show and reset to planning status
 */
export const removeAllWatchedEpisodes = async (watchlistId: string): Promise<boolean> => {
    // Delete all watched episodes since unwatched episodes are not stored
    const { error: deleteError } = await supabase
        .from('watchlist_episodes')
        .delete()
        .eq('watchlist_id', watchlistId)

    if (deleteError) {
        console.error('Failed to delete all watched episodes:', deleteError)
        return false
    }

    // Reset the watchlist item to planning status
    await supabase
        .from('watchlist')
        .update({
            status: 'planning',
            current_episode: 0,
            current_season: 1,
            watched_episodes_count: 0,
            next_season_number: 1,
            next_episode_number: 1,
            completed_at: null,
            updated_at: new Date().toISOString()
        })
        .eq('id', watchlistId)

    // Invalidate cache
    await invalidateUserCache()

    return true
}

/**
 * Get the count of watched episodes for a watchlist item.
 * Counts directly from watchlist_episodes for accuracy.
 */
export const getWatchedEpisodeCount = async (watchlistId: string): Promise<number> => {
    const { count, error } = await supabase
        .from('watchlist_episodes')
        .select('*', { count: 'exact', head: true })
        .eq('watchlist_id', watchlistId)

    if (error) {
        console.error('Failed to count watched episodes:', error)
        return 0
    }

    return count || 0
}

/**
 * Update watchlist status from 'planning' to 'watching' when episodes are marked
 */
export const updateStatusToWatching = async (watchlistId: string): Promise<void> => {
    try {
        await supabase
            .from('watchlist')
            .update({
                status: 'watching',
                updated_at: new Date().toISOString()
            })
            .eq('id', watchlistId)
            .eq('status', 'planning')
    } catch (err) {
        console.error('Failed to update status to watching:', err)
    }
}

/**
 * Mark a TV show as fully watched by directly setting the status.
 * The status row is persisted immediately (so the show moves to Finished and
 * callers can celebrate right away), then the rest of the work — computing the
 * accurate released-episode count, invalidating the cache, and saving every
 * episode row — continues in the background so individual episode tracking
 * still works.
 * If the show has ended on TMDB, sets status to 'completed'.
 * If still airing, sets status to 'caught_up'.
 *
 * Pass `{ awaitPersist: true }` when the caller needs every episode row to
 * already exist in `watchlist_episodes` before this resolves (e.g. so a
 * follow-up `getWatchedEpisodes()` reflects the full set instead of racing
 * the background save). The default fast path keeps the background step
 * fire-and-forget.
 */
export const markShowAsFullyWatched = async (
    watchlistId: string,
    tmdbId: number,
    options?: { awaitPersist?: boolean }
): Promise<string> => {
    try {
        const details = await getTVDetails(tmdbId)
        const showEnded = details.status === 'Ended' || details.status === 'Canceled'
        const newStatus = showEnded ? 'completed' : 'caught_up'

        // Provisional episode count so the UI is coherent immediately; the
        // background step patches it with the accurate released-episode count.
        const provisionalCount = details.number_of_episodes || 0

        // 1. Set status immediately - instant response
        const { error } = await supabase
            .from('watchlist')
            .update({
                status: newStatus,
                completed_at: showEnded ? new Date().toISOString() : null,
                current_episode: provisionalCount,
                current_season: details.number_of_seasons || 1,
                total_episodes: provisionalCount,
                total_seasons: details.number_of_seasons || 1,
                watched_episodes_count: provisionalCount,
                next_season_number: null,
                next_episode_number: null,
                updated_at: new Date().toISOString()
            })
            .eq('id', watchlistId)

        if (error) {
            console.error('Failed to mark show as fully watched:', error)
            return 'planning'
        }

        // 2. Continue the heavy work in the background so the caller isn't
        // blocked on TMDB season fetches or episode inserts before celebrating.
        // With awaitPersist the caller needs the episode rows committed before
        // proceeding, so await the full completion instead.
        const persist = completeShowInBackground(watchlistId, tmdbId, newStatus, provisionalCount)
        if (options?.awaitPersist) {
            await persist
        } else {
            void persist
        }

        return newStatus
    } catch (err) {
        console.error('Failed to mark show as fully watched:', err)
        return 'planning'
    }
}

/**
 * Background continuation of `markShowAsFullyWatched`: patch the accurate
 * released-episode count, invalidate the cache so the Finished page reflects
 * the change, and save every episode row for individual episode tracking.
 * The status itself is already committed by the caller-facing fast path, so
 * errors here are logged and swallowed.
 */
const completeShowInBackground = async (
    watchlistId: string,
    tmdbId: number,
    _newStatus: string,
    fallbackCount: number
): Promise<void> => {
    try {
        const releasedCount = await countReleasedEpisodesAcrossSeasons(tmdbId)
        const episodeCount = releasedCount > 0 ? releasedCount : fallbackCount

        const { error } = await supabase
            .from('watchlist')
            .update({
                total_episodes: episodeCount,
                watched_episodes_count: episodeCount,
                current_episode: episodeCount,
                updated_at: new Date().toISOString()
            })
            .eq('id', watchlistId)

        if (error) {
            console.error(`Failed to patch released-episode count for show ${watchlistId}:`, error)
        }

        // Invalidate cache so the Finished page shows updated data
        await invalidateUserCache()

        // Save all episodes - ensures individual episode tracking still works.
        // Note: watchlist_episodes only stores watched episodes, so all
        // inserted rows are watched by default.
        // Retry once on failure so a transient TMDB/Supabase hiccup doesn't
        // leave the row set incomplete (which would otherwise let syncs revive
        // the show as "watching" later).
        try {
            await saveAllEpisodesForShow(tmdbId, watchlistId)
        } catch (err) {
            console.error(`Episode persist failed for ${watchlistId}, retrying:`, err)
            await saveAllEpisodesForShow(tmdbId, watchlistId)
        }
    } catch (err) {
        console.error(`Failed to finalize fully-watched show ${watchlistId}:`, err)
    }
}

/**
 * Check if the user has watched all episodes of the latest season.
 * If so, update status to 'caught_up' (only if show is still airing).
 * If the show has ended, this function does nothing - checkAndUpdateCompleted handles that.
 */
export const checkAndUpdateCaughtUp = async (watchlistId: string, tmdbId: number): Promise<void> => {
    try {
        const details = await getTVDetails(tmdbId)
        
        // Don't update to caught_up if the show has ended - let checkAndUpdateCompleted handle it
        if (details.status === 'Ended' || details.status === 'Canceled') {
            return
        }
        
        const latestSeasonNumber = details.number_of_seasons || 1

        // Get the latest season details from TMDB
        const seasonData = await getTVSeasonDetails(tmdbId, latestSeasonNumber)
        const totalEpisodesInLatestSeason = seasonData.episodes?.length || 0

        if (totalEpisodesInLatestSeason === 0) return

        const releaseIndex = getReleaseIndex(await getShowAirSchedule(tmdbId))

        // Count how many episodes of the latest season the user has watched
        const { count, error } = await supabase
            .from('watchlist_episodes')
            .select('*', { count: 'exact', head: true })
            .eq('watchlist_id', watchlistId)
            .eq('season_number', latestSeasonNumber)

        if (error) return

        const watchedInLatestSeason = count || 0

        // Check if there are any episodes that haven't aired yet (TMDB only knows
        // their calendar date, so TVmaze air times refine "today" episodes).
        const unreleasedEpisodes = seasonData.episodes?.filter((ep: { episode_number: number; air_date?: string }) => {
            return !isEpisodeAired(releaseIndex, latestSeasonNumber, ep.episode_number, ep.air_date)
        }) || []

        const releasedEpisodesCount = totalEpisodesInLatestSeason - unreleasedEpisodes.length

        // If all released episodes are watched OR there are no released episodes yet, set to caught_up
        if ((watchedInLatestSeason >= releasedEpisodesCount && releasedEpisodesCount > 0) || releasedEpisodesCount === 0) {
            // Only update if status is actually changing
            const { data: currentItem } = await supabase
                .from('watchlist')
                .select('status')
                .eq('id', watchlistId)
                .single()
            
            if (currentItem?.status !== 'caught_up') {
                await supabase
                    .from('watchlist')
                    .update({
                        status: 'caught_up',
                        current_season: latestSeasonNumber,
                        current_episode: totalEpisodesInLatestSeason,
                        updated_at: new Date().toISOString()
                    })
                    .eq('id', watchlistId)

                // Invalidate cache when status changes to caught_up
                await invalidateUserCache()
            }
        } else {
            // Still watching - there are released episodes that haven't been watched
            // Only update if status is actually changing
            const { data: currentItem } = await supabase
                .from('watchlist')
                .select('status')
                .eq('id', watchlistId)
                .single()
            
            if (currentItem?.status !== 'watching') {
                await supabase
                    .from('watchlist')
                    .update({
                        status: 'watching',
                        current_season: latestSeasonNumber,
                        current_episode: watchedInLatestSeason,
                        updated_at: new Date().toISOString()
                    })
                    .eq('id', watchlistId)
            }
        }
    } catch (err) {
        console.error('Failed to check caught_up status:', err)
    }
}

/**
 * Check if all episodes across ALL seasons are watched.
 * If the show has ended on TMDB, mark as 'completed'.
 * If the show is still airing, mark as 'caught_up'.
 * If no episodes are watched, reset to 'planning'.
 */
export const checkAndUpdateCompleted = async (watchlistId: string, tmdbId: number): Promise<boolean> => {
    try {
        const details = await withRetry(() => getTVDetails(tmdbId))
        const releaseIndex = getReleaseIndex(await withRetry(() => getShowAirSchedule(tmdbId)))

        // Count only released episodes across all seasons
        const seasonNumbers = (details.seasons || [])
            .filter((s: { season_number: number }) => s.season_number > 0)
            .map((s: { season_number: number }) => s.season_number)

        const releasedPerSeason = await mapWithConcurrency(
            seasonNumbers,
            async (seasonNum) => {
                const seasonData = await getTVSeasonDetails(tmdbId, seasonNum)
                const unreleasedInSeason = seasonData.episodes?.filter((ep: { episode_number: number; air_date?: string }) => {
                    return !isEpisodeAired(releaseIndex, seasonNum, ep.episode_number, ep.air_date)
                }).length || 0
                return (seasonData.episodes?.length || 0) - unreleasedInSeason
            }
        )

        const totalReleasedEpisodes = releasedPerSeason.reduce((sum, count) => sum + count, 0)

        if (totalReleasedEpisodes === 0) return false

        // Only update if status is actually changing
        const { data: currentItem } = await supabase
            .from('watchlist')
            .select('status, watched_episodes_count, total_episodes')
            .eq('id', watchlistId)
            .single()

        const rawWatchedCount = await getWatchedEpisodeCount(watchlistId)
        // Use the stored count as a floor so a fully-watched show can't be
        // revived by an undercount of episode rows (interrupted persistence).
        const storedWatchedCount = (currentItem as { watched_episodes_count?: number | null } | null)?.watched_episodes_count || 0
        const watchedCount = Math.max(rawWatchedCount, storedWatchedCount)

        // Calculate the current season and episode from the actual last watched episode
        const { season: currentSeason, episode: currentEpisode } =
            await getCurrentSeasonAndEpisodeFromWatched(watchlistId)

        if (watchedCount >= totalReleasedEpisodes) {
            // Check TMDB show status to determine if truly completed or just caught up
            const showEnded = details.status === 'Ended' || details.status === 'Canceled'
            const newStatus = showEnded ? 'completed' : 'caught_up'
            
            if (currentItem?.status !== newStatus) {
                await supabase
                    .from('watchlist')
                    .update({
                        status: newStatus,
                        current_season: currentSeason,
                        current_episode: currentEpisode,
                        total_episodes: totalReleasedEpisodes,
                        completed_at: showEnded ? new Date().toISOString() : null,
                        updated_at: new Date().toISOString()
                    })
                    .eq('id', watchlistId)

                // Invalidate cache when status changes to completed/caught_up
                await invalidateUserCache()
            }
        } else if (watchedCount === 0) {
            // No episodes watched, reset to planning
            if (currentItem?.status !== 'planning') {
                await supabase
                    .from('watchlist')
                    .update({
                        status: 'planning',
                        current_episode: 0,
                        current_season: 1,
                        total_episodes: totalReleasedEpisodes,
                        updated_at: new Date().toISOString()
                    })
                    .eq('id', watchlistId)

                // Invalidate cache when status changes away from completed/caught_up
                await invalidateUserCache()
            }
        } else {
            // Some episodes watched but not all - set to watching
            const needsStatusUpdate = currentItem?.status !== 'watching'
            
            await supabase
                .from('watchlist')
                .update({
                    status: 'watching',
                    current_season: currentSeason,
                    current_episode: currentEpisode,
                    total_episodes: totalReleasedEpisodes,
                    updated_at: new Date().toISOString()
                })
                .eq('id', watchlistId)
            
            if (needsStatusUpdate) {
                // Invalidate cache when status changes away from completed/caught_up
                await invalidateUserCache()
            }
        }
    } catch (err) {
        console.error('Failed to check completed status:', err)
        return false
    }

    return true
}

/**
 * Backfill tmdb_episode_id for episodes that have it as NULL
 */
export const backfillTmdbEpisodeIds = async (tmdbId: number, watchlistId: string): Promise<number> => {
    let fixedCount = 0
    try {
        const { data: episodes, error } = await supabase
            .from('watchlist_episodes')
            .select('season_number, episode_number, id')
            .eq('watchlist_id', watchlistId)
            .is('tmdb_episode_id', null)

        if (error || !episodes || episodes.length === 0) return 0

        const details = await getTVDetails(tmdbId)
        const seasonNumbers = (details.seasons || [])
            .filter((s: { season_number: number }) => s.season_number > 0)
            .map((s: { season_number: number }) => s.season_number)

        const episodeIdMap = new Map<string, number>()
        for (const season of seasonNumbers) {
            const sData = await getTVSeasonDetails(tmdbId, season)
            const sEpisodes = sData.episodes || []
            for (const ep of sEpisodes) {
                episodeIdMap.set(`${season}-${ep.episode_number}`, ep.id)
            }
        }

        for (const ep of episodes) {
            const key = `${ep.season_number}-${ep.episode_number}`
            const tmdbEpisodeId = episodeIdMap.get(key)
            if (tmdbEpisodeId) {
                const { error: updateError } = await supabase
                    .from('watchlist_episodes')
                    .update({ tmdb_episode_id: tmdbEpisodeId, updated_at: new Date().toISOString() })
                    .eq('id', ep.id)

                if (!updateError) {
                    fixedCount++
                }
            }
        }
    } catch (err) {
        console.error(`Failed to backfill tmdb_episode_ids for watchlist ${watchlistId}:`, err)
    }
    return fixedCount
}

/**
 * Recalculate progress for a single TV show
 */
export const recalculateProgress = async (showId: string): Promise<{ fixed: boolean; error?: string }> => {
    try {
        const { data: show, error: fetchError } = await supabase
            .from('watchlist')
            .select('*')
            .eq('id', showId)
            .single()

        if (fetchError || !show) {
            return { fixed: false, error: `Failed to fetch show: ${fetchError?.message || 'Not found'}` }
        }

        if (!show.tmdb_id) {
            return { fixed: false, error: 'No TMDB ID' }
        }

        const details = await getTVDetails(show.tmdb_id)
        const totalSeasons = details.number_of_seasons || 1

        const releaseIndex = getReleaseIndex(await getShowAirSchedule(show.tmdb_id))

        // Backfill tmdb_episode_id for episodes that are missing it
        await backfillTmdbEpisodeIds(show.tmdb_id, showId)

        // Ensure the episode catalog exists so getNextEpisodeToWatch can work
        // (shows added before the catalog system may not have rows)
        const { count: catalogCount } = await supabase
            .from('watchlist_episodes')
            .select('*', { count: 'exact', head: true })
            .eq('watchlist_id', showId)

        if (!catalogCount || catalogCount === 0) {
            await saveAllEpisodesForShow(show.tmdb_id, showId)
        }

        // Count only released episodes across all seasons
        let totalReleasedEpisodes = 0
        const seasonNumbers = (details.seasons || [])
            .filter((s: { season_number: number }) => s.season_number > 0)
            .map((s: { season_number: number }) => s.season_number)

        for (const seasonNum of seasonNumbers) {
            const seasonData = await getTVSeasonDetails(show.tmdb_id, seasonNum)
            const unreleasedInSeason = seasonData.episodes?.filter((ep: { episode_number: number; air_date?: string }) => {
                return !isEpisodeAired(releaseIndex, seasonNum, ep.episode_number, ep.air_date)
            }).length || 0
            
            totalReleasedEpisodes += (seasonData.episodes?.length || 0) - unreleasedInSeason
        }

        // Count watched episodes
        const watchedCount = await getWatchedEpisodeCount(showId)

        // Determine new status
        let newStatus = show.status
        let newCurrentEpisode = show.current_episode || 0
        let newCurrentSeason = show.current_season || 1

        if (totalReleasedEpisodes > 0 && watchedCount >= totalReleasedEpisodes) {
            // Check TMDB show status to determine if truly completed or just caught up
            const showEnded = details.status === 'Ended' || details.status === 'Canceled'
            newStatus = showEnded ? 'completed' : 'caught_up'
            const { season: calcSeason, episode: calcEpisode } =
                await getCurrentSeasonAndEpisodeFromWatched(showId)
            newCurrentSeason = calcSeason
            newCurrentEpisode = calcEpisode
        } else if (watchedCount > 0) {
            newStatus = 'watching'
            const { season: calcSeason, episode: calcEpisode } =
                await getCurrentSeasonAndEpisodeFromWatched(showId)
            newCurrentSeason = calcSeason
            newCurrentEpisode = calcEpisode
        } else {
            // No episodes watched, set to planning
            newStatus = 'planning'
            newCurrentEpisode = 0
            newCurrentSeason = 1
        }

        // Check if anything actually changed
        const statusChanged = newStatus !== show.status
        const episodesChanged = newCurrentEpisode !== show.current_episode
        const seasonsChanged = newCurrentSeason !== show.current_season
        const totalEpisodesChanged = totalReleasedEpisodes !== show.total_episodes
        const totalSeasonsChanged = totalSeasons !== show.total_seasons

        // Only update if something actually changed
        if (!statusChanged && !episodesChanged && !seasonsChanged && !totalEpisodesChanged && !totalSeasonsChanged) {
            return { fixed: false, error: 'No changes needed' }
        }

        const updates: Partial<WatchlistItem> = {
            total_episodes: totalReleasedEpisodes,
            total_seasons: totalSeasons,
            current_episode: newCurrentEpisode,
            current_season: newCurrentSeason,
            status: newStatus as WatchlistItem['status'],
            last_season_number: totalSeasons,
            updated_at: new Date().toISOString()
        }

        if (newStatus === 'completed') {
            updates.completed_at = show.completed_at || new Date().toISOString()
        }

        const { error: updateError } = await supabase
            .from('watchlist')
            .update(updates)
            .eq('id', showId)

        if (updateError) {
            return { fixed: false, error: `Failed to update: ${updateError.message}` }
        }

        return { fixed: true }
    } catch (err) {
        const message = err instanceof Error ? err.message : 'Unknown error'
        return { fixed: false, error: message }
    }
}

/**
 * Clean up duplicate episodes in watchlist_episodes for a given watchlist item
 */
export const cleanupDuplicateEpisodes = async (watchlistId: string): Promise<number> => {
    const { data: episodes, error } = await supabase
        .from('watchlist_episodes')
        .select('id, season_number, episode_number')
        .eq('watchlist_id', watchlistId)
        .order('created_at', { ascending: true })

    if (error || !episodes) return 0

    const seen = new Map<string, string[]>()
    const toDelete: string[] = []

    for (const ep of episodes) {
        const key = `${ep.season_number}-${ep.episode_number}`
        if (seen.has(key)) {
            toDelete.push(ep.id)
        } else {
            seen.set(key, [ep.id])
        }
    }

    if (toDelete.length === 0) return 0

    const batchSize = 100
    for (let i = 0; i < toDelete.length; i += batchSize) {
        const batch = toDelete.slice(i, i + batchSize)
        await supabase
            .from('watchlist_episodes')
            .delete()
            .in('id', batch)
    }

    return toDelete.length
}

/**
 * Check for and update new seasons for TV shows in a user's watchlist
 */
export const checkForNewSeasons = async (userId: string): Promise<{ updated: number; errors: number }> => {
    let updated = 0
    let errors = 0

    try {
        // Paginated fetch to support libraries larger than 1000 items
        const shows: any[] = []
        let hasMore = true
        let page = 0
        const pageSize = 1000
        while (hasMore) {
            const { data, error: fetchError } = await supabase
                .from('watchlist')
                .select('*')
                .eq('user_id', userId)
                .eq('media_type', 'tv')
                .range(page * pageSize, (page + 1) * pageSize - 1)

            if (fetchError) {
                throw new Error(`Failed to fetch watchlist: ${fetchError.message}`)
            }

            if (data && data.length > 0) {
                shows.push(...data)
                if (data.length < pageSize) {
                    hasMore = false
                }
            } else {
                hasMore = false
            }
            page++
        }

        if (shows.length === 0) {
            return { updated: 0, errors: 0 }
        }

        for (const show of shows) {
            if (!show.tmdb_id) continue

            try {
                const details = await getTVDetails(show.tmdb_id)
                const storedLastSeasonRaw = show.last_season_number as number | null | undefined
                const storedMissing = !storedLastSeasonRaw || storedLastSeasonRaw <= 0
                const releaseIndex = getReleaseIndex(await getShowAirSchedule(show.tmdb_id))

                // TMDB occasionally bumps number_of_seasons with a season that has
                // no episodes yet (announced/placeholder seasons). Only a season
                // that actually has episodes counts as new, so a completed or
                // caught_up show never flips back to watching for an empty one.
                const realSeasons = (details.seasons || [])
                    .filter((s: { season_number: number; episode_count?: number }) => s.season_number > 0 && (s.episode_count == null || s.episode_count > 0))
                const latestRealSeason = realSeasons.reduce((max, s) => Math.max(max, s.season_number), 0) || 1
                const storedLastSeason = storedMissing ? latestRealSeason : (storedLastSeasonRaw as number)
                const hasNewSeason = !storedMissing && latestRealSeason > storedLastSeason
                const seasonNeedsRepair = !storedMissing && storedLastSeason > latestRealSeason

                if (hasNewSeason || seasonNeedsRepair || storedMissing) {
                    // Count released episodes across all seasons, keeping the
                    // per-season breakdown so an announced season can be told
                    // apart from one that is genuinely new.
                    let totalReleasedEpisodes = 0
                    const releasedCountBySeason = new Map<number, number>()
                    const seasonNums = (details.seasons || [])
                        .filter((s: { season_number: number }) => s.season_number > 0)
                        .map((s: { season_number: number }) => s.season_number)
                    for (const sn of seasonNums) {
                        try {
                            const sd = await getTVSeasonDetails(show.tmdb_id, sn)
                            const released = sd.episodes?.filter((ep: { episode_number: number; air_date?: string }) => {
                                return isEpisodeAired(releaseIndex, sn, ep.episode_number, ep.air_date)
                            }).length || 0
                            totalReleasedEpisodes += released
                            releasedCountBySeason.set(sn, released)
                        } catch { /* skip */ }
                    }

                    // A season TMDB has already listed but that hasn't aired yet
                    // (announced, often with a placeholder episode) does not put
                    // the show back into watching. Only an actual new episode
                    // does — otherwise a 2027 premiere would strand a finished
                    // show on "watching" with nothing to watch.
                    const newSeasonHasReleasedEps = [...releasedCountBySeason.entries()]
                        .some(([sn, released]) => sn > storedLastSeason && released > 0)

                    const { error: updateError } = await supabase
                        .from('watchlist')
                        .update({
                            last_season_number: latestRealSeason,
                            total_seasons: latestRealSeason,
                            total_episodes: totalReleasedEpisodes > 0 ? totalReleasedEpisodes : undefined,
                            updated_at: new Date().toISOString()
                        })
                        .eq('id', show.id)

                    if (updateError) {
                        errors++
                        continue
                    }

                    updated++

                    // If a genuinely new season arrived and the show was
                    // completed or caught_up, move it back to watching
                    if (hasNewSeason && newSeasonHasReleasedEps && (show.status === 'completed' || show.status === 'caught_up')) {
                        await supabase
                            .from('watchlist')
                            .update({ status: 'watching', updated_at: new Date().toISOString() })
                            .eq('id', show.id)
                    }
                } else if (!hasNewSeason && !seasonNeedsRepair) {
                    // Self-heal: for shows TMDB marks as Ended/Canceled every episode
                    // has aired, so the released-episode total must equal TMDB's
                    // number_of_episodes. The old released-episode logic undercounted
                    // shows whose episodes exist on TMDB but not on TVmaze (bonus /
                    // special episodes), leaving a stale total_episodes behind.
                    const tmdbEnded = details.status === 'Ended' || details.status === 'Canceled'
                    const storedTotal = show.total_episodes as number | undefined
                    if (tmdbEnded && storedTotal != null && details.number_of_episodes != null && storedTotal !== details.number_of_episodes) {
                        const { error: totalError } = await supabase
                            .from('watchlist')
                            .update({
                                total_episodes: details.number_of_episodes,
                                updated_at: new Date().toISOString()
                            })
                            .eq('id', show.id)

                        if (totalError) {
                            console.error(`Failed to heal total_episodes for ${show.title}:`, totalError)
                        } else {
                            updated++
                        }
                    }
                }

                await new Promise(resolve => setTimeout(resolve, 100))
            } catch (err) {
                console.error(`Failed to check for new seasons for ${show.title}:`, err)
                errors++
            }
        }

        return { updated, errors }
    } catch (err) {
        console.error('Failed to check for new seasons:', err)
        return { updated, errors: errors + 1 }
    }
}

/**
 * Update last_season_number for all TV shows in a user's watchlist
 */
export const updateLastSeasonNumbers = async (
    userId: string,
    onProgress?: (current: number, total: number, currentShow?: string) => void
): Promise<{ updated: number; errors: number }> => {
    let updated = 0
    let errors = 0

    try {
        // Paginated fetch to support libraries larger than 1000 items
        const shows: any[] = []
        let hasMore = true
        let page = 0
        const pageSize = 1000
        while (hasMore) {
            const { data, error: fetchError } = await supabase
                .from('watchlist')
                .select('*')
                .eq('user_id', userId)
                .eq('media_type', 'tv')
                .range(page * pageSize, (page + 1) * pageSize - 1)

            if (fetchError) {
                throw new Error(`Failed to fetch watchlist: ${fetchError.message}`)
            }

            if (data && data.length > 0) {
                shows.push(...data)
                if (data.length < pageSize) {
                    hasMore = false
                }
            } else {
                hasMore = false
            }
            page++
        }

        if (shows.length === 0) {
            return { updated: 0, errors: 0 }
        }

        const total = shows.length
        onProgress?.(0, total)

        for (let i = 0; i < shows.length; i++) {
            const show = shows[i]
            onProgress?.(i + 1, total, show.title || 'Unknown Show')

            if (!show.tmdb_id) {
                errors++
                continue
            }

            try {
                const details = await getTVDetails(show.tmdb_id)
                const seasonNumbers = (details.seasons || [])
                    .filter((s: { season_number: number }) => s.season_number > 0)
                    .map((s: { season_number: number }) => s.season_number)

                const latestSeasonNumber = seasonNumbers.length > 0 ? Math.max(...seasonNumbers) : 1

                // Only update if the season number actually changed
                if (latestSeasonNumber !== show.last_season_number) {
                    const { error: updateError } = await supabase
                        .from('watchlist')
                        .update({ last_season_number: latestSeasonNumber, updated_at: new Date().toISOString() })
                        .eq('id', show.id)

                    if (!updateError) {
                        updated++
                    } else {
                        errors++
                    }
                } else {
                    // No change needed, but count as processed
                    updated++
                }

                await new Promise(resolve => setTimeout(resolve, 200))
            } catch (err) {
                console.error(`Failed to update last_season_number for ${show.title}:`, err)
                errors++
            }
        }

        return { updated, errors }
    } catch (err) {
        console.error('Failed to update last_season_numbers:', err)
        return { updated, errors: errors + 1 }
    }
}

/**
 * Fix all TV shows and movies with missing or invalid progress data for a user
 */
export const fixAllProgress = async (
    userId: string,
    onProgress?: (progress: FixProgress) => void
): Promise<FixProgress> => {
    const progress: FixProgress = {
        total: 0,
        processed: 0,
        fixed: 0,
        errors: 0,
        errorDetails: []
    }

    try {
        // Paginated fetch to support libraries larger than 1000 items
        const allItems: any[] = []
        let hasMore = true
        let page = 0
        const pageSize = 1000
        while (hasMore) {
            const { data, error: fetchError } = await supabase
                .from('watchlist')
                .select('*')
                .eq('user_id', userId)
                .in('media_type', ['tv', 'movie'])
                .range(page * pageSize, (page + 1) * pageSize - 1)

            if (fetchError) {
                throw new Error(`Failed to fetch watchlist: ${fetchError.message}`)
            }

            if (data && data.length > 0) {
                allItems.push(...data)
                if (data.length < pageSize) {
                    hasMore = false
                }
            } else {
                hasMore = false
            }
            page++
        }

        if (allItems.length === 0) {
            onProgress?.({
                ...progress,
                total: 0,
                currentShow: 'No items need fixing'
            })
            return progress
        }

        const itemsToFix: typeof allItems = []

        for (const item of allItems) {
            // For TV shows: check ALL shows - recalculateProgress will detect
            // if current_season, current_episode, or status needs fixing
            if (item.media_type === 'tv') {
                itemsToFix.push(item)
            } 
            // For movies: fix if status is 'watching' (should be 'planning' or 'completed')
            else if (item.media_type === 'movie') {
                if (item.status === 'watching') {
                    itemsToFix.push(item)
                }
            }
        }

        if (itemsToFix.length === 0) {
            onProgress?.({
                ...progress,
                total: 0,
                currentShow: 'No items need fixing'
            })
            return progress
        }

        progress.total = itemsToFix.length
        onProgress?.(progress)

        for (const item of itemsToFix) {
            progress.processed++
            progress.currentShow = item.title || 'Unknown Item'
            onProgress?.({ ...progress })

            try {
                if (item.media_type === 'tv') {
                    // For TV shows, recalculate progress
                    await cleanupDuplicateEpisodes(item.id)
                    const result = await recalculateProgress(item.id)
                    if (result.fixed) {
                        progress.fixed++
                    } else if (result.error && result.error !== 'No changes needed') {
                        progress.errors++
                        progress.errorDetails.push(`${item.title}: ${result.error}`)
                    }
                } else if (item.media_type === 'movie') {
                    // For movies, change 'watching' to 'planning'
                    const { error: updateError } = await supabase
                        .from('watchlist')
                        .update({
                            status: 'planning',
                            updated_at: new Date().toISOString()
                        })
                        .eq('id', item.id)

                    if (updateError) {
                        progress.errors++
                        progress.errorDetails.push(`${item.title}: ${updateError.message}`)
                    } else {
                        progress.fixed++
                    }
                }
            } catch (err) {
                progress.errors++
                const message = err instanceof Error ? err.message : 'Unknown error'
                progress.errorDetails.push(`${item.title}: ${message}`)
            }

            onProgress?.({ ...progress })
            await new Promise(resolve => setTimeout(resolve, 300))
        }

        progress.currentShow = undefined
        onProgress?.({ ...progress })

        // Invalidate cache so all pages show updated data
        await invalidateUserCache()

        return progress
    } catch (err) {
        progress.errors++
        const message = err instanceof Error ? err.message : 'Unknown error'
        progress.errorDetails.push(message)
        onProgress?.({ ...progress })
        return progress
    }
}

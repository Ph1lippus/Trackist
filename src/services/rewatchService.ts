import { supabase } from './supabaseClient'

export type RewatchEventType = 'movie' | 'episode' | 'tv_show'

export interface RewatchEvent {
    id: string
    media_catalog_id: string
    media_episode_id: string | null
    event_type: RewatchEventType
    title: string
    media_type: 'movie' | 'tv'
    watched_at: string
    runtime_minutes?: number | null
    season_number?: number | null
    episode_number?: number | null
}

interface EpisodeMetadata {
    id: string
    season_number: number
    episode_number: number
    runtime: number | null
}

interface CatalogMetadata {
    id: string
    title: string
    media_type: 'movie' | 'tv'
}

const fetchEpisodeMetadata = async (episodeIds: string[]): Promise<Map<string, EpisodeMetadata>> => {
    const episodes: EpisodeMetadata[] = []
    const batchSize = 500
    for (let index = 0; index < episodeIds.length; index += batchSize) {
        const { data, error } = await supabase
            .from('media_episodes')
            .select('id, season_number, episode_number, runtime')
            .in('id', episodeIds.slice(index, index + batchSize))

        if (error) throw error
        episodes.push(...(data ?? []))
    }

    return new Map(episodes.map(episode => [episode.id, episode]))
}

const fetchCatalogMetadata = async (catalogIds: string[]): Promise<Map<string, CatalogMetadata>> => {
    const catalog: CatalogMetadata[] = []
    const batchSize = 500
    for (let index = 0; index < catalogIds.length; index += batchSize) {
        const { data, error } = await supabase
            .from('media_catalog')
            .select('id, title, media_type')
            .in('id', catalogIds.slice(index, index + batchSize))

        if (error) throw error
        catalog.push(...(data ?? []) as CatalogMetadata[])
    }

    return new Map(catalog.map(item => [item.id, item]))
}

export const logMovieRewatch = async (watchlistId: string): Promise<void> => {
    const { error } = await supabase.rpc('log_rewatch', {
        p_watchlist_id: watchlistId,
        p_season_number: null,
        p_episode_number: null
    })

    if (error) throw error
}

export const logTVRewatchCompletion = async (watchlistId: string): Promise<void> => {
    const { error } = await supabase.rpc('log_tv_rewatch_completion', {
        p_watchlist_id: watchlistId
    })

    if (error) throw error
}

export const deleteRewatchEvent = async (eventId: string): Promise<void> => {
    const { error } = await supabase.rpc('delete_rewatch_event', {
        p_event_id: eventId
    })

    if (error) throw error
}

export const logEpisodeRewatch = async (
    watchlistId: string,
    seasonNumber: number,
    episodeNumber: number
): Promise<void> => {
    const { error } = await supabase.rpc('log_rewatch', {
        p_watchlist_id: watchlistId,
        p_season_number: seasonNumber,
        p_episode_number: episodeNumber
    })

    if (error) throw error
}

export const getMovieRewatchCount = async (mediaCatalogId: string): Promise<number> => {
    const { count, error } = await supabase
        .from('rewatch_events')
        .select('id', { count: 'exact', head: true })
        .eq('media_catalog_id', mediaCatalogId)
        .eq('event_type', 'movie')

    if (error) throw error
    return count ?? 0
}

export const getTVRewatchCount = async (mediaCatalogId: string): Promise<number> => {
    const { count, error } = await supabase
        .from('rewatch_events')
        .select('id', { count: 'exact', head: true })
        .eq('media_catalog_id', mediaCatalogId)
        .eq('event_type', 'tv_show')

    if (error) throw error
    return count ?? 0
}

export const getEpisodeRewatchCounts = async (mediaCatalogId: string): Promise<Record<string, number>> => {
    const events: Array<{ media_episode_id: string | null }> = []
    const pageSize = 1000
    let page = 0

    while (true) {
        const { data, error } = await supabase
            .from('rewatch_events')
            .select('media_episode_id')
            .eq('media_catalog_id', mediaCatalogId)
            .eq('event_type', 'episode')
            .range(page * pageSize, (page + 1) * pageSize - 1)

        if (error) throw error
        if (!data?.length) break

        events.push(...data)
        if (data.length < pageSize) break
        page++
    }

    if (events.length === 0) return {}

    const episodeIds = [...new Set(events.map(event => event.media_episode_id).filter(
        (id): id is string => id !== null
    ))]
    if (episodeIds.length === 0) return {}

    const episodeMetadata = await fetchEpisodeMetadata(episodeIds)
    const counts: Record<string, number> = {}

    for (const event of events) {
        if (!event.media_episode_id) continue
        const episode = episodeMetadata.get(event.media_episode_id)
        if (!episode) continue
        const key = `${episode.season_number}-${episode.episode_number}`
        counts[key] = (counts[key] ?? 0) + 1
    }

    return counts
}

export const getRewatchEvents = async (): Promise<RewatchEvent[]> => {
    const events: Array<Pick<
        RewatchEvent,
        'id' | 'media_catalog_id' | 'media_episode_id' | 'event_type' | 'watched_at'
    >> = []
    const pageSize = 1000
    let page = 0

    while (true) {
        const { data, error } = await supabase
            .from('rewatch_events')
            .select('id, media_catalog_id, media_episode_id, event_type, watched_at')
            .order('watched_at', { ascending: false })
            .range(page * pageSize, (page + 1) * pageSize - 1)

        if (error) throw error
        if (!data?.length) break

        events.push(...data)
        if (data.length < pageSize) break
        page++
    }

    const episodeIds = [...new Set(events
        .map(event => event.media_episode_id)
        .filter((id): id is string => id !== null))]
    const episodeMetadata = await fetchEpisodeMetadata(episodeIds)
    const catalogIds = [...new Set(events.map(event => event.media_catalog_id))]
    const catalogMetadata = await fetchCatalogMetadata(catalogIds)

    return events.map(event => {
        const catalog = catalogMetadata.get(event.media_catalog_id)
        if (!catalog) throw new Error(`Missing media catalog entry for rewatch event ${event.id}`)

        const episode = event.media_episode_id
            ? episodeMetadata.get(event.media_episode_id)
            : null

        return {
            ...event,
            event_type: event.event_type as RewatchEventType,
            title: catalog.title,
            media_type: catalog.media_type,
            runtime_minutes: episode?.runtime ?? null,
            season_number: episode?.season_number ?? null,
            episode_number: episode?.episode_number ?? null
        }
    })
}

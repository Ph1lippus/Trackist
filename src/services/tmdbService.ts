import type { TMDBResult, TVEpisodeGroupDetail, TVEpisodeGroupSummary } from '../types'
import { getCachedOrFetch } from './cacheService'


const IMAGE_BASE = 'https://image.tmdb.org/t/p'

export const imageUrl = (path: string | null | undefined, size: string = 'w500'): string | null => {
    if (!path) return null
    return `${IMAGE_BASE}/${size}${path}`
}

export const getBackdropUrl = (path: string | null | undefined, size: string = 'w1280'): string | null => {
    if (!path) return null
    return `${IMAGE_BASE}/${size}${path}`
}


export const imageUrlOriginal = (path: string | null | undefined): string | null => {
    if (!path) return null
    return `${IMAGE_BASE}/original${path}`
}


const ALLOWED_TMDB_PATHS = ['/search/', '/person/', '/movie/', '/tv/', '/trending/', '/discover/', '/genre/'] as const

function isAllowedPath(path: string): boolean {
    const basePath = path.split('?')[0]
    const allowed = ALLOWED_TMDB_PATHS.some(prefix => basePath.startsWith(prefix))
    if (!allowed) {
        console.warn('[tmdbProxy] Blocked path:', path, 'basePath:', basePath, 'allowedPrefixes:', ALLOWED_TMDB_PATHS)
    }
    return allowed
}

// Simple in-memory cache for TMDB API responses (bounded to avoid unbounded
// growth over a long session — e.g. repeated random picks of distinct titles).
const tmdbCache = new Map<string, { data: any; expiry: number }>()
const TMDB_CACHE_TTL = 5 * 60 * 1000 // 5 minutes
const TMDB_CACHE_MAX_ENTRIES = 200

async function tmdbProxy(path: string): Promise<Response> {
    if (!path.startsWith('/')) {
        throw new Error(`Invalid TMDB path: ${path}`)
    }
    if (!isAllowedPath(path)) {
        throw new Error(`TMDB path not allowed: ${path}`)
    }
    
    // Check cache first
    const cacheKey = path
    const cached = tmdbCache.get(cacheKey)
    const now = Date.now()
    
    if (cached && now < cached.expiry) {
        // Refresh recency so the LRU eviction below drops cold entries first.
        tmdbCache.delete(cacheKey)
        tmdbCache.set(cacheKey, cached)
        return new Response(JSON.stringify(cached.data), {
            status: 200,
            headers: { 'Content-Type': 'application/json' }
        })
    }
    
    const url = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/tmdb-proxy?path=${encodeURIComponent(path)}&_t=${Date.now()}`
    const res = await fetch(url)
    
    // Cache successful responses
    if (res.ok) {
        try {
            const data = await res.clone().json()
            if (tmdbCache.size >= TMDB_CACHE_MAX_ENTRIES) {
                const oldest = tmdbCache.keys().next().value
                if (oldest !== undefined) tmdbCache.delete(oldest)
            }
            tmdbCache.set(cacheKey, { data, expiry: now + TMDB_CACHE_TTL })
        } catch (e) {
            // Ignore cache errors
        }
    }
    
    return res
}

export const searchMulti = async (query: string, page: number = 1): Promise<{ results: TMDBResult[]; total_pages?: number }> => {
    const res = await tmdbProxy(`/search/multi?query=${encodeURIComponent(query)}&page=${page}`)
    if (!res.ok) {
        throw new Error(`TMDB API error: ${res.status} ${res.statusText}`)
    }
    return res.json()
}

export const searchPerson = async (query: string, page: number = 1): Promise<{ results: TMDBResult[]; total_pages?: number }> => {
    const res = await tmdbProxy(`/search/person?query=${encodeURIComponent(query)}&page=${page}`)
    if (!res.ok) {
        throw new Error(`TMDB API error: ${res.status} ${res.statusText}`)
    }
    return res.json()
}

export const getPersonDetails = async (id: number): Promise<{
    id: number
    name: string
    profile_path?: string | null
    biography?: string
    birthday?: string
    place_of_birth?: string
    known_for_department?: string
    popularity?: number
    gender?: number
    known_for?: TMDBResult[]
}> => {
    const res = await tmdbProxy(`/person/${id}`)
    if (!res.ok) {
        throw new Error(`TMDB API error: ${res.status} ${res.statusText}`)
    }
    return sanitizePersonDetails(await res.json())
}

export const getPopularMovies = async (page: number = 1, vote_count_gte?: number): Promise<{ results: TMDBResult[] }> => {
    const path = vote_count_gte
        ? `/movie/popular?page=${page}&vote_count.gte=${vote_count_gte}`
        : `/movie/popular?page=${page}`
    const res = await tmdbProxy(path)
    if (!res.ok) {
        throw new Error(`TMDB API error: ${res.status} ${res.statusText}`)
    }
    return res.json()
}

export const getPopularTVShows = async (page: number = 1, vote_count_gte?: number): Promise<{ results: TMDBResult[] }> => {
    const path = vote_count_gte
        ? `/tv/popular?page=${page}&vote_count.gte=${vote_count_gte}`
        : `/tv/popular?page=${page}`
    const res = await tmdbProxy(path)
    if (!res.ok) {
        throw new Error(`TMDB API error: ${res.status} ${res.statusText}`)
    }
    return res.json()
}

export const getTrending = async (timeWindow: 'day' | 'week' = 'day'): Promise<{ results: TMDBResult[] }> => {
    const res = await tmdbProxy(`/trending/all/${timeWindow}`)
    if (!res.ok) {
        throw new Error(`TMDB API error: ${res.status} ${res.statusText}`)
    }
    return res.json()
}

export const getTopRatedMovies = async (page: number = 1): Promise<{ results: TMDBResult[] }> => {
    const res = await tmdbProxy(`/movie/top_rated?page=${page}`)
    if (!res.ok) {
        throw new Error(`TMDB API error: ${res.status} ${res.statusText}`)
    }
    return res.json()
}

export const getTopRatedTVShows = async (page: number = 1): Promise<{ results: TMDBResult[] }> => {
    const res = await tmdbProxy(`/tv/top_rated?page=${page}`)
    if (!res.ok) {
        throw new Error(`TMDB API error: ${res.status} ${res.statusText}`)
    }
    return res.json()
}

export const getMovieDetails = async (id: number): Promise<{
    id: number
    title: string
    overview?: string
    poster_path?: string | null
    backdrop_path?: string | null
    release_date?: string
    vote_average?: number
    vote_count?: number
    genres?: { id: number; name: string }[]
    runtime?: number
    status?: string
    tagline?: string
    production_companies?: { id: number; name: string; logo_path?: string | null; origin_country?: string }[]
    images?: { logos?: { file_path: string; language?: string }[]; backdrops?: any[]; posters?: any[]; stills?: any[] }
    external_ids?: { imdb_id?: string }
    videos?: {
        results: {
            id: string
            key: string
            name: string
            site: string
            type: string
            official: boolean
        }[]
    }
}> => {
    const res = await tmdbProxy(`/movie/${id}?append_to_response=images,external_ids,credits,videos,release_dates&include_image_language=en,null`)
    if (!res.ok) {
        throw new Error(`TMDB API error: ${res.status} ${res.statusText}`)
    }
    return sanitizeMovieDetails(await res.json())
}

/** A single release entry inside TMDB's `release_dates` payload. */
export interface TMDBReleaseDateEntry {
    certification?: string
    /** ISO timestamp or YYYY-MM-DD — the date part is what we store. */
    release_date?: string
    /** 1=Premiere, 2=Theatrical (limited), 3=Theatrical (wide), 4=Digital, 5=TV, 6=DVD */
    type?: number
}

export interface TMDBReleaseDateCountry {
    iso_3166_1: string
    release_dates?: TMDBReleaseDateEntry[]
}

/**
 * Resolve the country-specific theatrical and digital release dates from
 * TMDB's `release_dates` payload (appended by getMovieDetails, or fetched via
 * fetchMovieReleaseDates).
 *
 * Mirrors the sync-movie-releases edge function exactly — types 1/2/3 are
 * theatrical (premiere / limited / wide), type 4 is digital, and the earliest
 * entry of each kind wins — so the date written when a movie is added always
 * matches what the cron would compute later.
 *
 * Returns undefined fields when the country has no usable entries; callers
 * fall back to TMDB's primary `release_date`.
 */
export const getCountryReleaseDates = (
    results: TMDBReleaseDateCountry[] | undefined | null,
    countryCode: string
): { theatrical?: string; digital?: string } => {
    if (!results || results.length === 0 || !countryCode) return {}

    const country = results.find(r => r.iso_3166_1 === countryCode.toUpperCase())
    const entries = country?.release_dates || []

    const dayOf = (entry: TMDBReleaseDateEntry): string =>
        entry.release_date ? entry.release_date.split('T')[0] : ''

    const isReleasedDay = (entry: TMDBReleaseDateEntry): boolean => /^\d{4}-\d{2}-\d{2}$/.test(dayOf(entry))

    const theatrical = entries
        .filter(e => (e.type === 1 || e.type === 2 || e.type === 3) && isReleasedDay(e))
        .map(dayOf)
        .sort()[0]

    const digital = entries
        .filter(e => e.type === 4 && isReleasedDay(e))
        .map(dayOf)
        .sort()[0]

    return { theatrical: theatrical || undefined, digital: digital || undefined }
}

/**
 * Fetch TMDB's per-country release dates for a movie. Used when the movie
 * details payload wasn't fetched with `release_dates` appended (adds from
 * search/discover results) and when re-localizing a user's watchlist after a
 * country change.
 */
export const fetchMovieReleaseDates = async (tmdbId: number): Promise<TMDBReleaseDateCountry[]> => {
    const res = await tmdbProxy(`/movie/${tmdbId}/release_dates`)
    if (!res.ok) {
        throw new Error(`TMDB API error: ${res.status} ${res.statusText}`)
    }
    const data = await res.json() as { results?: TMDBReleaseDateCountry[] }
    return Array.isArray(data.results) ? data.results : []
}

export const getTVShowDetails = async (id: number): Promise<{
    id: number
    name: string
    overview?: string
    poster_path?: string | null
    backdrop_path?: string | null
    first_air_date?: string
    vote_average?: number
    vote_count?: number
    genres?: { id: number; name: string }[]
    number_of_seasons?: number
    number_of_episodes?: number
    seasons?: { season_number: number; episode_count: number; air_date?: string }[]
    status?: string
    episode_run_time?: number[]
    production_companies?: { id: number; name: string; logo_path?: string | null; origin_country?: string }[]
    images?: { logos?: { file_path: string; language?: string }[]; backdrops?: any[]; posters?: any[]; stills?: any[] }
    external_ids?: { imdb_id?: string }
    videos?: {
        results: {
            id: string
            key: string
            name: string
            site: string
            type: string
            official: boolean
        }[]
    }
    credits?: {
        cast: {
            id: number
            name: string
            character: string
            profile_path?: string | null
            order: number
        }[]
    }
}> => {
    const res = await tmdbProxy(`/tv/${id}?append_to_response=images,external_ids,credits,videos,content_ratings&include_image_language=en,null`)
    if (!res.ok) {
        throw new Error(`TMDB API error: ${res.status} ${res.statusText}`)
    }
    return sanitizeTVShowDetails(await res.json())
}

export const getTVDetails = getTVShowDetails

export interface ListFeatureDetails {
    title: string
    overview?: string
    backdrop_path?: string | null
    poster_path?: string | null
    images?: {
        logos?: { file_path: string; language?: string | null }[]
        backdrops?: {
            file_path: string
            iso_639_1?: string | null
            width?: number
            vote_average?: number
            vote_count?: number
        }[]
        posters?: {
            file_path: string
            iso_639_1?: string | null
            width?: number
            height?: number
            vote_average?: number
            vote_count?: number
        }[]
    }
}

export const getListFeatureDetails = (
    mediaType: 'movie' | 'tv',
    id: number
): Promise<ListFeatureDetails> => getCachedOrFetch(
    'list-feature-details-v3',
    `${mediaType}:${id}`,
    async () => {
        const path = mediaType === 'movie'
            ? `/movie/${id}?append_to_response=images&include_image_language=en,null`
            : `/tv/${id}?append_to_response=images&include_image_language=en,null`
        const res = await tmdbProxy(path)
        if (!res.ok) {
            throw new Error(`TMDB API error: ${res.status} ${res.statusText}`)
        }

        const data = await res.json() as {
            title?: string
            name?: string
            overview?: string
            backdrop_path?: string | null
            poster_path?: string | null
            images?: ListFeatureDetails['images']
        }
        const title = mediaType === 'movie' ? data.title : data.name
        if (!title) {
            throw new Error(`TMDB returned no title for ${mediaType} ${id}`)
        }

        return {
            title,
            overview: data.overview,
            backdrop_path: data.backdrop_path,
            poster_path: data.poster_path,
            images: data.images,
        }
    },
    { ttl: 24 * 60 * 60 * 1000, staleWhileRevalidate: true }
)

export const getTVSeasonCredits = async (tvId: number, seasonNumber: number): Promise<{ cast: { id: number; name: string; character?: string; profile_path?: string | null; order?: number }[] }> => {
    const res = await tmdbProxy(`/tv/${tvId}/season/${seasonNumber}/credits`)
    if (!res.ok) {
        throw new Error(`TMDB API error: ${res.status} ${res.statusText}`)
    }
    return sanitizeCredits(await res.json()) as unknown as { cast: { id: number; name: string; character?: string; profile_path?: string | null; order?: number }[] }
}
export const getTVSeasonDetails = async (tvId: number, seasonNumber: number): Promise<{
    id: number
    season_number: number
    episodes: {
        id: number
        episode_number: number
        name: string
        overview?: string
        still_path?: string | null
        air_date?: string
        vote_average?: number
        runtime?: number
    }[]
}> => {
    const res = await tmdbProxy(`/tv/${tvId}/season/${seasonNumber}`)
    if (!res.ok) {
        throw new Error(`TMDB API error: ${res.status} ${res.statusText}`)
    }
    return res.json()
}

export const getTVEpisodeDetails = async (tvId: number, seasonNumber: number, episodeNumber: number): Promise<{
    id: number
    episode_number: number
    name: string
    overview?: string
    still_path?: string | null
    air_date?: string
    vote_average?: number
    runtime?: number
}> => {
    const res = await tmdbProxy(`/tv/${tvId}/season/${seasonNumber}/episode/${episodeNumber}`)
    if (!res.ok) {
        throw new Error(`TMDB API error: ${res.status} ${res.statusText}`)
    }
    return res.json()
}

/**
 * Lists the alternative episode orderings ("episode groups") TMDB keeps for a
 * series. This is the ONLY way to discover them - the default `seasons` array
 * on `/tv/{id}` carries no group reference at all.
 *
 * Most groups cover only part of a series, so callers must compare
 * `episode_count` against the sum of `seasons[].episode_count` before using one.
 */
export const getTVEpisodeGroups = async (tvId: number): Promise<TVEpisodeGroupSummary[]> => {
    const res = await tmdbProxy(`/tv/${tvId}/episode_groups`)
    if (!res.ok) {
        if (res.status === 404) return []
        throw new Error(`TMDB API error: ${res.status} ${res.statusText}`)
    }
    const data = await res.json()
    const results = Array.isArray(data?.results) ? data.results : []
    return results.filter((g: unknown): g is TVEpisodeGroupSummary => !!g && typeof g === 'object' && typeof (g as TVEpisodeGroupSummary).id === 'string')
}

/**
 * Fetches one episode group's full contents. Every entry carries the episode's
 * ORIGINAL (aired-order) season/episode alongside the position it occupies in
 * this group, which is what makes remapping between the two orderings possible.
 */
export const getTVEpisodeGroup = async (groupId: string): Promise<TVEpisodeGroupDetail> => {
    const res = await tmdbProxy(`/tv/episode_group/${groupId}?language=en-US`)
    if (!res.ok) {
        throw new Error(`TMDB API error: ${res.status} ${res.statusText}`)
    }
    return res.json()
}

export const getSimilarMovies = async (id: number, page: number = 1): Promise<{ results: TMDBResult[] }> => {
    const res = await tmdbProxy(`/movie/${id}/similar?page=${page}`)
    if (!res.ok) {
        throw new Error(`TMDB API error: ${res.status} ${res.statusText}`)
    }
    return res.json()
}

export const getSimilarTVShows = async (id: number, page: number = 1): Promise<{ results: TMDBResult[] }> => {
    const res = await tmdbProxy(`/tv/${id}/similar?page=${page}`)
    if (!res.ok) {
        throw new Error(`TMDB API error: ${res.status} ${res.statusText}`)
    }
    return res.json()
}

export const getMovieCredits = async (id: number): Promise<{
    cast: {
        id: number
        name: string
        character: string
        profile_path?: string | null
        order: number
        popularity?: number
        known_for_department?: string
    }[]
    crew: {
        id: number
        name: string
        job: string
        profile_path?: string | null
        department: string
    }[]
}> => {
    const res = await tmdbProxy(`/movie/${id}/credits`)
    return res.json()
}

export const getTVShowCredits = async (id: number): Promise<{
    cast: {
        id: number
        name: string
        character: string
        profile_path?: string | null
        order: number
        popularity?: number
        known_for_department?: string
    }[]
    crew: {
        id: number
        name: string
        job: string
        profile_path?: string | null
        department: string
    }[]
}> => {
    const res = await tmdbProxy(`/tv/${id}/credits`)
    return res.json()
}

export const getVideos = async (id: number, mediaType: 'movie' | 'tv'): Promise<{
    results: {
        id: string
        key: string
        name: string
        site: string
        type: string
        official: boolean
    }[]
}> => {
    const res = await tmdbProxy(`/${mediaType}/${id}/videos`)
    if (!res.ok) {
        throw new Error(`TMDB API error: ${res.status} ${res.statusText}`)
    }
    return res.json()
}

export const getWatchProviders = async (id: number, mediaType: 'movie' | 'tv'): Promise<{
    results?: {
        flatrate?: { provider_id: number; provider_name: string; logo_path?: string | null }[]
    }[]
}> => {
    const res = await tmdbProxy(`/${mediaType}/${id}/watch/providers`)
    if (!res.ok) {
        throw new Error(`TMDB API error: ${res.status} ${res.statusText}`)
    }
    return res.json()
}

export const getExternalIds = async (id: number, mediaType: 'movie' | 'tv'): Promise<{
    imdb_id?: string
    facebook_id?: string
    instagram_id?: string
    twitter_id?: string
}> => {
    const res = await tmdbProxy(`/${mediaType}/${id}/external_ids`)
    if (!res.ok) {
        throw new Error(`TMDB API error: ${res.status} ${res.statusText}`)
    }
    return res.json()
}


export const isNoLanguageCode = (value?: string | null): boolean => {
    if (value == null) return true
    if (value.trim() === '') return true
    const normalized = value.trim().toLowerCase().replace(/[-_].*$/, '')
    return normalized === 'xx' || normalized === 'und'
}

export const getBestBackdropPath = (backdrops: any[] | undefined | null): string | null => {
    if (!backdrops || backdrops.length === 0) return null

    const candidates = backdrops
        .filter(b => isNoLanguageCode(b.iso_639_1))
        .sort((a, b) => {
            const aWidth = a.width ?? 0
            const bWidth = b.width ?? 0
            if (bWidth !== aWidth) return bWidth - aWidth

            const aVote = a.vote_average ?? 0
            const bVote = b.vote_average ?? 0
            if (bVote !== aVote) return bVote - aVote

            const aCount = a.vote_count ?? 0
            const bCount = b.vote_count ?? 0
            if (bCount !== aCount) return bCount - aCount

            return 0
        })

    return candidates[0]?.file_path ?? null
}

/**
 * Best poster for hero backgrounds: highest-rated poster with no language
 * (iso_639_1 null/empty/xx/und), mirroring getBestBackdropPath. Returns null so callers
 * fall through to the backdrop logic when only language posters exist.
 */
export const getBestPoster = (posters: any[] | undefined | null): string | null => {
    if (!posters || posters.length === 0) return null

    const candidates = posters
        .filter(p => isNoLanguageCode(p.iso_639_1))
        .sort((a, b) => {
            const aHeight = a.height ?? 0
            const bHeight = b.height ?? 0
            if (bHeight !== aHeight) return bHeight - aHeight

            const aVote = a.vote_average ?? 0
            const bVote = b.vote_average ?? 0
            if (bVote !== aVote) return bVote - aVote

            const aCount = a.vote_count ?? 0
            const bCount = b.vote_count ?? 0
            if (bCount !== aCount) return bCount - aCount

            return 0
        })

    return candidates[0]?.file_path ?? null
}

// --- Payload sanitization ---------------------------------------------------
// Guarantees the shapes stored in the cache (and rendered) can never crash on a
// malformed TMDB response. Arrays are coerced to arrays of plain objects, null
// entries are dropped, and missing sections become safe defaults.

const safeArray = <T extends object>(value: unknown): T[] => {
    if (!Array.isArray(value)) return []
    return value.filter((item): item is T => item !== null && typeof item === 'object')
}

const safeObject = <T extends object>(value: unknown): T | undefined => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
    return value as T
}

const sanitizeImages = (images: unknown): { logos: object[]; backdrops: object[]; posters: object[]; stills: object[] } => {
    const img = safeObject<{ logos?: unknown; backdrops?: unknown; posters?: unknown; stills?: unknown }>(images) ?? {}
    return {
        logos: safeArray<object>(img.logos),
        backdrops: safeArray<object>(img.backdrops),
        posters: safeArray<object>(img.posters),
        stills: safeArray<object>(img.stills),
    }
}

export const sanitizeMovieDetails = <T extends Record<string, unknown>>(data: T): T => {
    const d = (safeObject<Record<string, unknown>>(data) ?? {}) as Record<string, unknown>
    return {
        ...d,
        genres: safeArray<object>(d.genres),
        credits: { cast: safeArray<object>((d.credits as { cast?: unknown } | undefined)?.cast) },
        images: sanitizeImages(d.images),
        videos: { results: safeArray<object>((d.videos as { results?: unknown } | undefined)?.results) },
        release_dates: { results: safeArray<object>((d.release_dates as { results?: unknown } | undefined)?.results) },
        external_ids: safeObject<object>(d.external_ids),
    } as unknown as T
}

export const sanitizeTVShowDetails = <T extends Record<string, unknown>>(data: T): T => {
    const d = (safeObject<Record<string, unknown>>(data) ?? {}) as Record<string, unknown>
    return {
        ...d,
        genres: safeArray<object>(d.genres),
        seasons: safeArray<object>(d.seasons),
        credits: { cast: safeArray<object>((d.credits as { cast?: unknown } | undefined)?.cast) },
        images: sanitizeImages(d.images),
        videos: { results: safeArray<object>((d.videos as { results?: unknown } | undefined)?.results) },
        content_ratings: { results: safeArray<object>((d.content_ratings as { results?: unknown } | undefined)?.results) },
        external_ids: safeObject<object>(d.external_ids),
    } as unknown as T
}

export const sanitizePersonDetails = <T extends Record<string, unknown>>(data: T): T => {
    const d = (safeObject<Record<string, unknown>>(data) ?? {}) as Record<string, unknown>
    return {
        ...d,
        known_for: safeArray<object>(d.known_for),
    } as unknown as T
}

const sanitizeCredits = (data: unknown): { cast: object[] } => {
    const d = safeObject<{ cast?: unknown }>(data) ?? {}
    return { cast: safeArray<object>(d.cast) }
}






export const getPersonMovies = async (id: number): Promise<{ results: TMDBResult[] }> => {
    const res = await tmdbProxy(`/person/${id}/movie_credits`)
    if (!res.ok) {
        throw new Error(`TMDB API error: ${res.status} ${res.statusText}`)
    }
    return sanitizeCredits(await res.json()) as unknown as { results: TMDBResult[] }
}


export const getPersonTV = async (id: number): Promise<{ results: TMDBResult[] }> => {
    const res = await tmdbProxy(`/person/${id}/tv_credits`)
    if (!res.ok) {
        throw new Error(`TMDB API error: ${res.status} ${res.statusText}`)
    }
    return sanitizeCredits(await res.json()) as unknown as { results: TMDBResult[] }
}


export const getPopularPeople = async (page: number = 1): Promise<{ results: TMDBResult[] }> => {
    const res = await tmdbProxy(`/person/popular?page=${page}`)
    if (!res.ok) {
        throw new Error(`TMDB API error: ${res.status} ${res.statusText}`)
    }
    return res.json()
}




export const discoverMovies = async (options: { page?: number; sort_by?: string; with_genres?: string; primary_release_date_gte?: string; primary_release_date_lte?: string; vote_count_gte?: number } = {}): Promise<{ results: TMDBResult[] }> => {
    const params = new URLSearchParams()
    if (options.page) params.set('page', String(options.page))
    if (options.sort_by) params.set('sort_by', options.sort_by)
    if (options.with_genres) params.set('with_genres', options.with_genres)
    if (options.primary_release_date_gte) params.set('primary_release_date.gte', options.primary_release_date_gte)
    if (options.primary_release_date_lte) params.set('primary_release_date.lte', options.primary_release_date_lte)
    if (options.vote_count_gte) params.set('vote_count.gte', String(options.vote_count_gte))
    const res = await tmdbProxy(`/discover/movie?${params.toString()}`)
    if (!res.ok) {
        throw new Error(`TMDB API error: ${res.status} ${res.statusText}`)
    }
    return res.json()
}

export const discoverTV = async (options: { page?: number; sort_by?: string; with_genres?: string; first_air_date_gte?: string; first_air_date_lte?: string; vote_count_gte?: number } = {}): Promise<{ results: TMDBResult[] }> => {
    const params = new URLSearchParams()
    if (options.page) params.set('page', String(options.page))
    if (options.sort_by) params.set('sort_by', options.sort_by)
    if (options.with_genres) params.set('with_genres', options.with_genres)
    if (options.first_air_date_gte) params.set('first_air_date.gte', options.first_air_date_gte)
    if (options.first_air_date_lte) params.set('first_air_date.lte', options.first_air_date_lte)
    if (options.vote_count_gte) params.set('vote_count.gte', String(options.vote_count_gte))
    const res = await tmdbProxy(`/discover/tv?${params.toString()}`)
    if (!res.ok) {
        throw new Error(`TMDB API error: ${res.status} ${res.statusText}`)
    }
    return res.json()
}

export const getGenres = async (type: 'movie' | 'tv'): Promise<{ genres: { id: number; name: string }[] }> => {
    const path = type === 'movie' ? '/genre/movie/list' : '/genre/tv/list'
    const res = await tmdbProxy(path)
    if (!res.ok) {
        throw new Error(`TMDB API error: ${res.status} ${res.statusText}`)
    }
    return res.json()
}







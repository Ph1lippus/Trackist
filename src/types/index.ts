export interface TMDBResult {
    id: number
    title?: string
    name?: string
    media_type?: 'movie' | 'tv' | 'person'
    poster_path?: string | null
    backdrop_path?: string | null
    profile_path?: string | null
    overview?: string
    release_date?: string
    first_air_date?: string
    last_air_date?: string
    vote_average?: number
    vote_count?: number
    genres?: Array<{ id: number; name: string }>
    credits?: {
        cast?: Array<{ id: number; name: string; profile_path?: string | null; character: string; order: number }>
    }
    aggregate_credits?: {
        cast?: Array<{ id: number; name: string; profile_path?: string }>
    }
    runtime?: number
    episodes?: number
    number_of_episodes?: number
    seasons?: Array<{ season_number: number; episode_count?: number }>
    number_of_seasons?: number
    status?: string
    known_for?: TMDBResult[]
    known_for_department?: string
    biography?: string
    birthday?: string
    place_of_birth?: string
    popularity?: number
    gender?: number
    images?: {
        logos?: Array<{
            file_path: string
            iso_639_1?: string | null
        }>
        backdrops?: Array<{
        file_path: string
        width: number
        height: number
        iso_639_1?: string | null
        vote_average?: number
        vote_count?: number
        }>
        posters?: Array<{
        file_path: string
        width: number
        height: number
        iso_639_1?: string | null
        vote_average?: number
        vote_count?: number
        }>
        stills?: Array<{
        file_path: string
        width: number
        height: number
        iso_639_1?: string | null
        vote_average?: number
        vote_count?: number
        }>
    }
    release_dates?: {
        results?: Array<{
            iso_3166_1: string
            release_dates: Array<{
                certification: string
                /** ISO timestamp or YYYY-MM-DD */
                release_date?: string
                /** 1/2/3 = theatrical, 4 = digital (TMDB release type) */
                type?: number
            }>
        }>
    }
    videos?: {
        results?: Array<{ type: string; site: string; key: string }>
    }
    'watch/providers'?: {
        results?: Array<{ iso_3166_1: string; flatrate?: Array<{ logo_path: string }>; buy?: Array<{ logo_path: string }>; rent?: Array<{ logo_path: string }> }>
    }
    content_ratings?: {
        results?: Array<{ iso_3166_1: string; rating: string }>
    }
    external_ids?: {
        imdb_id?: string
        tvdb_id?: number
        facebook_id?: string
        instagram_id?: string
        twitter_id?: string
    }
}

/**
 * One of the alternative episode orderings TMDB keeps for a TV series
 * (`GET /tv/{id}/episode_groups`). The default `seasons` array never exposes a
 * group id, so these are only reachable through the dedicated endpoints.
 *
 * A show can have many (Dragon Ball Z Kai has 17) and most of them cover only
 * part of the series, so consumers must check `episode_count` against the sum of
 * `seasons[].episode_count` before trusting a group.
 */
export interface TVEpisodeGroupSummary {
    id: string
    name: string
    description?: string
    /** 1 = Original aired, 2 = DVD, 3 = Absolute, 4 = Modified, 5 = TV, 6 = TV, 7 = Final cut. */
    type?: number
    /** Number of sub-groups; each one behaves as a "season" in this ordering. */
    group_count?: number
    /** Total episodes across every sub-group. */
    episode_count?: number
    network?: {
        id?: number
        name?: string
        logo_path?: string | null
    }
}

/** A single episode inside an episode group, carrying its ORIGINAL TMDB coordinates. */
export interface TVEpisodeGroupEntry {
    id: number
    /** Season this episode belongs to in the show's default (aired) ordering. */
    season_number: number
    /** Episode number within that default season (NOT its number in the group). */
    episode_number: number
    /** Zero-based position within the sub-group, i.e. the group's episode number is `order + 1`. */
    order: number
    name?: string
    air_date?: string | null
    runtime?: number | null
    still_path?: string | null
    vote_average?: number
    overview?: string
}

export interface TVEpisodeGroupDetail extends TVEpisodeGroupSummary {
    groups: Array<{
        id: string
        name: string
        description?: string
        /** Season number this sub-group maps to; starts at 1. */
        order: number
        episodes: TVEpisodeGroupEntry[]
    }>
}

export interface WatchlistItem {
    id: string
    user_id: string
    media_type: 'movie' | 'tv'
    media_catalog_id?: string
    tmdb_id?: number
    anilist_id?: number
    title: string
    poster_path?: string
    overview?: string
    release_date?: string
    /** Country-localized digital release (kept in sync by sync-movie-releases). */
    digital_release_date?: string
    vote_average?: number
    total_seasons?: number
    total_episodes?: number
    current_season?: number
    current_episode?: number
    status: 'planning' | 'watching' | 'paused' | 'completed' | 'dropped' | 'caught_up'
    rating?: number
    notes?: string
    added_at: string
    updated_at: string
    started_watching_at?: string
    completed_at?: string
    last_watched_at?: string
    last_season_number?: number
    last_season_check?: string
    watched_episodes_count?: number
    next_season_number?: number
    next_episode_number?: number
    next_episode_to_watch?: {
        season_number: number
        episode_number: number
    }
    has_new_episodes?: boolean
}

export interface Genre {
    id: number
    name: string
}

export interface WatchlistEpisode {
    id: string
    watchlist_id: string
    season_number: number
    episode_number: number
    tmdb_episode_id?: number
    anilist_episode_id?: number
    title?: string
    still_path?: string
    overview?: string
    vote_average?: number
    air_date?: string
    runtime?: number
    user_rating?: number
    notes?: string
    created_at: string
    updated_at: string
}

export interface UserList {
    id: string
    user_id: string
    title: string
    description?: string
    is_public: boolean
    completed_at?: string
    created_at: string
    updated_at: string
    profiles?: {
        display_name: string
        avatar_url?: string
    }
    poster?: string | null
    item_count?: number
    watched_count?: number
}

export interface ListItem {
    id: string
    list_id: string
    media_type: 'movie' | 'tv'
    tmdb_id: number
    anilist_id?: number
    title: string
    poster_path?: string
    overview?: string
    release_date?: string
    vote_average?: number
    added_at: string
    watched_at?: string
    position?: number
}


import { getCachedOrFetch } from './cacheService'
import { getMovieCredits, getTVShowCredits } from './tmdbService'
import type { CastMember } from '../components/CastList'

export interface PopularCastMember extends CastMember {
    popularity: number
    appearances: number
}

// Cap how many titles are scanned so very large lists stay responsive. Credits
// are cached for a week, so repeat visits are served from cache without TMDB calls.
const MAX_TITLES_TO_SCAN = 60
const CONCURRENCY = 6

/**
 * Aggregate the best-known actors/actresses across a list of movies and TV
 * shows, ranked by TMDB popularity (billing order breaks ties). Only cast with
 * a profile photo are returned, deduped by person id.
 */
export const fetchListPopularCast = async (
    items: { media_type: 'movie' | 'tv'; tmdb_id: number }[]
): Promise<PopularCastMember[]> => {
    const unique = new Map<string, { media_type: 'movie' | 'tv'; tmdb_id: number }>()
    for (const item of items) {
        unique.set(`${item.media_type}:${item.tmdb_id}`, item)
    }
    const targets = Array.from(unique.values()).slice(0, MAX_TITLES_TO_SCAN)
    if (targets.length === 0) return []

    const byId = new Map<number, PopularCastMember>()
    let cursor = 0

    const worker = async () => {
        while (cursor < targets.length) {
            const target = targets[cursor++]
            try {
                const credits = await getCachedOrFetch(
                    'list-title-credits-v1',
                    `${target.media_type}:${target.tmdb_id}`,
                    () => target.media_type === 'movie'
                        ? getMovieCredits(target.tmdb_id)
                        : getTVShowCredits(target.tmdb_id),
                    { ttl: 7 * 24 * 60 * 60 * 1000 }
                )

                for (const member of credits.cast ?? []) {
                    if (!member || typeof member.id !== 'number' || !member.profile_path) continue
                    if (member.known_for_department && member.known_for_department !== 'Acting') continue

                    const popularity = member.popularity ?? 0
                    const existing = byId.get(member.id)
                    if (!existing) {
                        byId.set(member.id, {
                            id: member.id,
                            name: member.name,
                            character: member.character,
                            profile_path: member.profile_path,
                            order: member.order,
                            popularity,
                            appearances: 1,
                        })
                    } else {
                        existing.popularity = Math.max(existing.popularity, popularity)
                        existing.appearances += 1
                        if ((member.order ?? Number.MAX_SAFE_INTEGER) < (existing.order ?? Number.MAX_SAFE_INTEGER)) {
                            existing.character = member.character
                            existing.order = member.order
                        }
                    }
                }
            } catch (error) {
                console.error(`Failed to load credits for ${target.media_type} ${target.tmdb_id}:`, error)
            }
        }
    }

    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, targets.length) }, () => worker()))

    return Array.from(byId.values()).sort((a, b) =>
        b.popularity - a.popularity ||
        (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER) ||
        a.name.localeCompare(b.name)
    )
}

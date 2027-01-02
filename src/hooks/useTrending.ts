import { useEffect, useState } from 'react'
import { getTrending } from '../services/tmdbService'
import { getCachedOrFetch } from '../services/cacheService'
import { mediaKey } from '../stores/discoverStore'
import type { TMDBResult } from '../types'

export type TrendingItem = TMDBResult & { media_type: 'movie' | 'tv'; backdrop_path: string }

const MAX_ITEMS = 20
const TRENDING_TTL = 60 * 60 * 1000 // 1 hour
const MIN_VOTE_COUNT = 100

const sanitize = (results: TMDBResult[]): TrendingItem[] => {
    const seen = new Set<string>()
    return results.filter((item): item is TrendingItem => {
        if (item.media_type !== 'movie' && item.media_type !== 'tv') return false
        if (!item.backdrop_path) return false
        if ((item.vote_count ?? 0) < MIN_VOTE_COUNT) return false
        const key = mediaKey(item.media_type, item.id)
        if (seen.has(key)) return false
        seen.add(key)
        return true
    })
}

// Alternate movies and shows so auto-rotation doesn't dwell on one type.
const interleave = (items: TrendingItem[]): TrendingItem[] => {
    const movies = items.filter((item) => item.media_type === 'movie')
    const shows = items.filter((item) => item.media_type === 'tv')
    const result: TrendingItem[] = []
    const max = Math.max(movies.length, shows.length)
    for (let i = 0; i < max && result.length < MAX_ITEMS; i++) {
        if (movies[i]) result.push(movies[i])
        if (shows[i]) result.push(shows[i])
    }
    return result
}

export function useTrending() {
    const [items, setItems] = useState<TrendingItem[]>([])
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState<string | null>(null)

    useEffect(() => {
        let cancelled = false

        const load = async () => {
            try {
                const data = await getCachedOrFetch(
                    'trending',
                    'day',
                    () => getTrending('day'),
                    { ttl: TRENDING_TTL, staleWhileRevalidate: true }
                )
                let curated = interleave(sanitize(data.results ?? []))

                if (curated.length < 4) {
                    try {
                        const weekly = await getCachedOrFetch(
                            'trending',
                            'week',
                            () => getTrending('week'),
                            { ttl: TRENDING_TTL, staleWhileRevalidate: true }
                        )
                        curated = interleave(sanitize([...curated, ...(weekly.results ?? [])]))
                    } catch {
                        // Daily trending is enough; ignore weekly fallback failure.
                    }
                }

                if (!cancelled) {
                    setItems(curated)
                    setError(null)
                }
            } catch (err) {
                console.error('[useTrending] Failed to fetch trending:', err)
                if (!cancelled) setError('Could not load trending titles')
            } finally {
                if (!cancelled) setLoading(false)
            }
        }

        void load()
        return () => { cancelled = true }
    }, [])

    return { items, loading, error }
}

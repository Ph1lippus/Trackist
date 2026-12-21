import React, { useEffect, useState, useMemo } from 'react'
import { supabase } from '../services/supabaseClient'
import { useLibraryStore } from '../stores/useLibraryStore'
import { usePageTitle } from '../hooks/usePageTitle'
import ConfirmModal from '../components/modals/ConfirmModal'
import { deleteRewatchEvent, getRewatchEvents, type RewatchEvent } from '../services/rewatchService'

interface EpisodeStats {
    totalEpisodesWatched: number
    totalWatchTimeMinutes: number
}

const formatHours = (minutes: number): string => {
    const hours = minutes / 60
    if (hours >= 1000) return `${(hours / 1000).toFixed(1)}k hrs`
    return `${Math.round(hours).toLocaleString()} hrs`
}

const Statistics: React.FC = () => {
    usePageTitle('Track1st - Statistics')
    const [episodeStats, setEpisodeStats] = useState<EpisodeStats>({ totalEpisodesWatched: 0, totalWatchTimeMinutes: 0 })
    const [rewatchEvents, setRewatchEvents] = useState<RewatchEvent[]>([])
    const [rewatchLoading, setRewatchLoading] = useState(true)
    const [rewatchError, setRewatchError] = useState<string | null>(null)
    const [rewatchToRemove, setRewatchToRemove] = useState<RewatchEvent | null>(null)
    const [rewatchRemovalLoading, setRewatchRemovalLoading] = useState(false)
    const [rewatchRemovalError, setRewatchRemovalError] = useState<string | null>(null)

    const handleRemoveRewatch = async () => {
        if (!rewatchToRemove || rewatchRemovalLoading) return

        setRewatchRemovalLoading(true)
        setRewatchRemovalError(null)
        try {
            await deleteRewatchEvent(rewatchToRemove.id)
            setRewatchEvents(events => events.filter(event => event.id !== rewatchToRemove.id))
            setRewatchToRemove(null)
        } catch (error) {
            console.error('Failed to remove rewatch event:', error)
            setRewatchRemovalError('This rewatch entry could not be removed. Please try again.')
        } finally {
            setRewatchRemovalLoading(false)
        }
    }

    useEffect(() => {
        const fetchEpisodeStats = async () => {
            try {
                const { data, error } = await supabase.rpc('get_my_watch_statistics')
                if (!error && data && data.length > 0) {
                    setEpisodeStats({
                        totalEpisodesWatched: Number(data[0].total_episodes_watched) || 0,
                        totalWatchTimeMinutes: Number(data[0].total_watch_time_minutes) || 0
                    })
                }
            } catch (err) {
                console.error('Failed to fetch episode statistics:', err)
            }
        }
        fetchEpisodeStats()
    }, [])

    useEffect(() => {
        let active = true
        void getRewatchEvents()
            .then(events => {
                if (active) setRewatchEvents(events)
            })
            .catch((err: unknown) => {
                console.error('Failed to fetch rewatch statistics:', err)
                if (active) setRewatchError('Rewatch statistics could not be loaded.')
            })
            .finally(() => {
                if (active) setRewatchLoading(false)
            })

        return () => { active = false }
    }, [])

    const items = useLibraryStore((state) => state.allItems)

    const stats = useMemo(() => {
        const movies = items.filter(i => i.media_type === 'movie')
        const tvShows = items.filter(i => i.media_type === 'tv')

        const totalCompleted = items.filter(i => i.status === 'completed').length
        const totalWatching = items.filter(i => i.status === 'watching').length
        const totalPlanning = items.filter(i => i.status === 'planning').length
        const totalDropped = items.filter(i => i.status === 'dropped').length
        const totalCaughtUp = items.filter(i => i.status === 'caught_up').length
        const totalPaused = items.filter(i => i.status === 'paused').length

        const moviesCompleted = movies.filter(i => i.status === 'completed').length
        const tvCompleted = tvShows.filter(i => i.status === 'completed').length
        const tvCaughtUp = tvShows.filter(i => i.status === 'caught_up').length

        const scoredItems = items.filter(i => i.vote_average != null && i.vote_average > 0)
        const avgScore = scoredItems.length > 0
            ? Math.round((scoredItems.reduce((sum, i) => sum + (i.vote_average || 0), 0) / scoredItems.length) * 10) / 10
            : null

        const highestScored = scoredItems.length > 0
            ? scoredItems.reduce((best, curr) => (curr.vote_average || 0) > (best?.vote_average || 0) ? curr : best, scoredItems[0])
            : null

        const lowestScored = scoredItems.length > 0
            ? scoredItems.reduce((worst, curr) => (curr.vote_average || 0) < (worst?.vote_average || 0) ? curr : worst, scoredItems[0])
            : null

        const completionRate = items.length > 0
            ? Math.round((totalCompleted / items.length) * 100)
            : 0

        const scoreBuckets = [
            { label: '0-2', min: 0, max: 2, count: 0 },
            { label: '2-4', min: 2, max: 4, count: 0 },
            { label: '4-6', min: 4, max: 6, count: 0 },
            { label: '6-8', min: 6, max: 8, count: 0 },
            { label: '8-10', min: 8, max: 10, count: 0 },
        ]
        scoredItems.forEach(item => {
            const score = item.vote_average || 0
            const bucket = scoreBuckets.find(b => score >= b.min && score < b.max)
            if (bucket) bucket.count++
            else if (score === 10) scoreBuckets[4].count++
        })

        const yearMap = new Map<number, number>()
        items.forEach(item => {
            const year = new Date(item.added_at).getFullYear()
            if (!isNaN(year)) {
                yearMap.set(year, (yearMap.get(year) || 0) + 1)
            }
        })
        const yearsAdded = Array.from(yearMap.entries())
            .sort((a, b) => a[0] - b[0])
            .map(([year, count]) => ({ year, count }))

        const tvInProgress = tvShows.filter(i => i.status === 'watching' || i.status === 'caught_up')
        const avgProgressInWatching = tvInProgress.length > 0
            ? Math.round(tvInProgress.reduce((sum, i) => sum + (i.current_episode || 0), 0) / tvInProgress.length)
            : 0

        const movieCompletionRate = movies.length > 0 ? Math.round((moviesCompleted / movies.length) * 100) : 0
        const tvCompletionRate = tvShows.length > 0 ? Math.round((tvCompleted / tvShows.length) * 100) : 0

        const rewatchGroups = new Map<string, {
            mediaCatalogId: string
            title: string
            media_type: 'movie' | 'tv'
            count: number
            movieCount: number
            episodeCount: number
            tvShowCount: number
        }>()
        let movieRewatchCount = 0
        let episodeRewatchCount = 0
        let tvShowRewatchCount = 0
        for (const event of rewatchEvents) {
            if (event.event_type === 'movie') movieRewatchCount++
            else if (event.event_type === 'episode') episodeRewatchCount++
            else tvShowRewatchCount++

            const group = rewatchGroups.get(event.media_catalog_id) ?? {
                mediaCatalogId: event.media_catalog_id,
                title: event.title,
                media_type: event.media_type,
                count: 0,
                movieCount: 0,
                episodeCount: 0,
                tvShowCount: 0
            }
            group.count++
            if (event.event_type === 'movie') group.movieCount++
            else if (event.event_type === 'episode') group.episodeCount++
            else group.tvShowCount++
            rewatchGroups.set(event.media_catalog_id, group)
        }

        const rewatchByMonthMap = new Map<string, number>()
        const currentMonth = new Date()
        const rewatchMonths = Array.from({ length: 12 }, (_, index) => {
            const date = new Date(currentMonth.getFullYear(), currentMonth.getMonth() - 11 + index, 1)
            const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
            rewatchByMonthMap.set(key, 0)
            return { key, label: date.toLocaleString(undefined, { month: 'short' }) }
        })
        for (const event of rewatchEvents) {
            const date = new Date(event.watched_at)
            if (Number.isNaN(date.getTime())) continue
            const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
            if (rewatchByMonthMap.has(key)) {
                rewatchByMonthMap.set(key, (rewatchByMonthMap.get(key) ?? 0) + 1)
            }
        }
        const rewatchTimeline = rewatchMonths.map(month => ({
            ...month,
            count: rewatchByMonthMap.get(month.key) ?? 0
        }))
        const topRewatched = [...rewatchGroups.values()]
            .sort((a, b) => b.count - a.count || a.title.localeCompare(b.title))
            .slice(0, 5)
        const totalEpisodeViewings = episodeStats.totalEpisodesWatched + episodeRewatchCount
        const completedMovieCount = movies.filter(item => item.completed_at).length
        const totalViewingEvents = completedMovieCount + episodeStats.totalEpisodesWatched + rewatchEvents.length
        const totalTvWatchTimeMinutes = episodeStats.totalWatchTimeMinutes + rewatchEvents.reduce(
            (total, event) => total + (event.event_type === 'episode' ? event.runtime_minutes ?? 0 : 0),
            0
        )
        const avgEpisodesPerShow = tvShows.length > 0
            ? Math.round(totalEpisodeViewings / tvShows.length)
            : 0
        const avgWatchTimePerEpisode = totalEpisodeViewings > 0
            ? Math.round(totalTvWatchTimeMinutes / totalEpisodeViewings)
            : 0
        const totalWatchHours = Math.round(totalTvWatchTimeMinutes / 60)
        const totalDaysWatching = Math.round(totalTvWatchTimeMinutes / 1440)

        const mostAddedType = items.length > 0
            ? (movies.length >= tvShows.length ? 'Movies' : 'TV Shows')
            : null

        const now = new Date()
        const thisMonth = items.filter(i => i.status === 'completed' && i.completed_at && new Date(i.completed_at).getMonth() === now.getMonth() && new Date(i.completed_at).getFullYear() === now.getFullYear()).length
        const lastMonth = items.filter(i => i.status === 'completed' && i.completed_at && new Date(i.completed_at).getMonth() === ((now.getMonth() + 11) % 12) && new Date(i.completed_at).getFullYear() === (now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear())).length

        return {
            totalItems: items.length,
            totalMovies: movies.length,
            totalTvShows: tvShows.length,
            totalCompleted,
            totalWatching,
            totalPlanning,
            totalDropped,
            totalCaughtUp,
            totalPaused,
            moviesCompleted,
            tvCompleted,
            tvCaughtUp,
            avgScore,
            highestScored,
            lowestScored,
            completionRate,
            scoreBuckets,
            yearsAdded,
            avgEpisodesPerShow,
            avgProgressInWatching,
            movieCompletionRate,
            tvCompletionRate,
            avgWatchTimePerEpisode,
            totalWatchHours,
            totalDaysWatching,
            totalEpisodesWatched: episodeStats.totalEpisodesWatched,
            totalEpisodeViewings,
            totalViewingEvents,
            totalWatchTimeMinutes: totalTvWatchTimeMinutes,
            totalRewatchEvents: rewatchEvents.length,
            movieRewatchCount,
            episodeRewatchCount,
            tvShowRewatchCount,
            rewatchedTitleCount: new Set(rewatchEvents.map(event => event.media_catalog_id)).size,
            rewatchTimeline,
            topRewatched,
            mostAddedType,
            thisMonthCompleted: thisMonth,
            lastMonthCompleted: lastMonth
        }
    }, [items, episodeStats, rewatchEvents])

    const statusData = useMemo(() => {
        return [
            { label: 'Completed', count: stats.totalCompleted, color: '#68ffae' },
            { label: 'Watching', count: stats.totalWatching, color: '#ffc107' },
            { label: 'Planning', count: stats.totalPlanning, color: '#b0b0b0' },
            { label: 'Caught Up', count: stats.totalCaughtUp, color: '#0096ff' },
            { label: 'Paused', count: stats.totalPaused, color: '#9c27b0' },
            { label: 'Dropped', count: stats.totalDropped, color: '#f44336' },
        ].filter(s => s.count > 0)
    }, [stats])

    const maxScoreCount = Math.max(...stats.scoreBuckets.map(b => b.count), 1)
    const maxYearCount = Math.max(...stats.yearsAdded.map(y => y.count), 1)
    const maxRewatchMonth = Math.max(...stats.rewatchTimeline.map(month => month.count), 1)

    return (
        <div className="statistics-page">
            <div className="statistics-container">
                <div className="stats-hero">
                    <div className="stats-hero__header">
                        <p className="stats-hero__eyebrow">YOUR WATCHING JOURNEY</p>
                        <h1 className="stats-hero__title">Your Statistics</h1>
                        <p className="stats-hero__subtitle">Everything about your watching journey</p>
                    </div>
                    <div className="stats-hero__grid">
                        <div className="stats-hero-card stats-hero-card--primary">
                            <div className="stats-hero-card__value">{stats.totalItems}</div>
                            <div className="stats-hero-card__label">Titles</div>
                        </div>
                        <div className="stats-hero-card stats-hero-card--mint">
                            <div className="stats-hero-card__value">{stats.moviesCompleted}</div>
                            <div className="stats-hero-card__label">Movies Finished</div>
                        </div>
                        <div className="stats-hero-card stats-hero-card--gold">
                            <div className="stats-hero-card__value">{stats.tvCompleted}</div>
                            <div className="stats-hero-card__label">Shows Finished</div>
                        </div>
                        <div className="stats-hero-card stats-hero-card--blue">
                            <div className="stats-hero-card__value">{stats.tvCaughtUp}</div>
                            <div className="stats-hero-card__label">Shows Caught Up</div>
                        </div>
                        <div className="stats-hero-card stats-hero-card--orange">
                            <div className="stats-hero-card__value">{stats.totalWatching}</div>
                            <div className="stats-hero-card__label">Watching</div>
                        </div>
                        <div className="stats-hero-card stats-hero-card--cyan">
                            <div className="stats-hero-card__value">{stats.totalPlanning}</div>
                            <div className="stats-hero-card__label">Planned</div>
                        </div>
                        <div className="stats-hero-card stats-hero-card--blue">
                            <div className="stats-hero-card__value">{stats.completionRate}%</div>
                            <div className="stats-hero-card__label">Completion</div>
                        </div>
                        <div className="stats-hero-card stats-hero-card--teal">
                            <div className="stats-hero-card__value">{rewatchLoading || rewatchError ? '—' : stats.movieRewatchCount.toLocaleString()}</div>
                            <div className="stats-hero-card__label">Movie Replays</div>
                        </div>
                        <div className="stats-hero-card stats-hero-card--purple">
                            <div className="stats-hero-card__value">{rewatchLoading || rewatchError ? '—' : stats.episodeRewatchCount.toLocaleString()}</div>
                            <div className="stats-hero-card__label">Episode Replays</div>
                        </div>
                        <div className="stats-hero-card stats-hero-card--pink">
                            <div className="stats-hero-card__value">{rewatchLoading || rewatchError ? '—' : stats.tvShowRewatchCount.toLocaleString()}</div>
                            <div className="stats-hero-card__label">Show Replays</div>
                        </div>
                        <div className="stats-hero-card stats-hero-card--blue">
                            <div className="stats-hero-card__value">{stats.totalEpisodeViewings.toLocaleString()}</div>
                            <div className="stats-hero-card__label">Episode Views</div>
                        </div>
                        <div className="stats-hero-card stats-hero-card--purple">
                            <div className="stats-hero-card__value">{formatHours(stats.totalWatchTimeMinutes)}</div>
                            <div className="stats-hero-card__label">TV Time</div>
                        </div>
                        <div className="stats-hero-card stats-hero-card--orange">
                            <div className="stats-hero-card__value">{rewatchLoading || rewatchError ? '—' : stats.totalViewingEvents.toLocaleString()}</div>
                            <div className="stats-hero-card__label">Total Views</div>
                        </div>
                    </div>
                </div>

                <div className="stats-grid stats-grid--2col">
                    <div className="stats-panel">
                        <h3 className="stats-panel__title">Completion Rate</h3>
                        <div className="stats-completion">
                            <div className="stats-completion__ring" style={{ '--progress': `${stats.completionRate * 3.6}deg` } as React.CSSProperties}>
                                <div className="stats-completion__ring-inner">
                                    <span className="stats-completion__value">{stats.completionRate}%</span>
                                    <span className="stats-completion__label">completed</span>
                                </div>
                            </div>
                            <div className="stats-completion__details">
                                <div className="stats-completion__row"><span>Completed</span><strong>{stats.totalCompleted}</strong></div>
                                <div className="stats-completion__row"><span>In Progress</span><strong>{stats.totalWatching + stats.totalCaughtUp}</strong></div>
                                <div className="stats-completion__row"><span>Planned</span><strong>{stats.totalPlanning}</strong></div>
                                <div className="stats-completion__row"><span>Paused</span><strong>{stats.totalPaused}</strong></div>
                                <div className="stats-completion__row"><span>Dropped</span><strong>{stats.totalDropped}</strong></div>
                            </div>
                        </div>
                    </div>

                    <div className="stats-panel">
                        <h3 className="stats-panel__title">Media Type Breakdown</h3>
                        <div className="stats-media">
                            <div className="stats-media__item">
                                <div className="stats-media__header"><span className="stats-media__label">Movies</span><span className="stats-media__count">{stats.totalMovies}</span></div>
                                <div className="stats-media__bar"><div className="stats-media__fill stats-media__fill--movies" style={{ width: `${stats.totalItems > 0 ? (stats.totalMovies / stats.totalItems) * 100 : 0}%` }} /></div>
                                <div className="stats-media__sub"><span>{stats.moviesCompleted} completed</span><span className="stats-media__rate">{stats.movieCompletionRate}%</span></div>
                            </div>
                            <div className="stats-media__item">
                                <div className="stats-media__header"><span className="stats-media__label">TV Shows</span><span className="stats-media__count">{stats.totalTvShows}</span></div>
                                <div className="stats-media__bar"><div className="stats-media__fill stats-media__fill--tv" style={{ width: `${stats.totalItems > 0 ? (stats.totalTvShows / stats.totalItems) * 100 : 0}%` }} /></div>
                                <div className="stats-media__sub"><span>{stats.tvCompleted} completed</span><span className="stats-media__rate">{stats.tvCompletionRate}%</span></div>
                            </div>
                        </div>
                    </div>
                </div>

                <div className="stats-panel">
                    <h3 className="stats-panel__title">Status Breakdown</h3>
                    <div className="stats-status">
                        {statusData.map(status => (
                            <div className="stats-status__item" key={status.label}>
                                <div className="stats-status__header">
                                    <span className="stats-status__label">{status.label}</span>
                                    <span className="stats-status__count">{status.count}</span>
                                </div>
                                <div className="stats-status__bar"><div className="stats-status__fill" style={{ width: `${stats.totalItems > 0 ? (status.count / stats.totalItems) * 100 : 0}%`, background: `linear-gradient(90deg, ${status.color}, ${status.color}cc)` }} /></div>
                            </div>
                        ))}
                        {statusData.length === 0 && <p className="stats-empty">No items in your library yet.</p>}
                    </div>
                </div>

                <div className="stats-grid stats-grid--2col">
                    <div className="stats-panel">
                        <h3 className="stats-panel__title">TMDB Score Distribution</h3>
                        <div className="stats-rating">
                            {stats.scoreBuckets.map(bucket => (
                                <div className="stats-rating__row" key={bucket.label}>
                                    <span className="stats-rating__label">{bucket.label}</span>
                                    <div className="stats-rating__bar"><div className="stats-rating__fill" style={{ width: `${(bucket.count / maxScoreCount) * 100}%`, opacity: bucket.count > 0 ? 0.4 + (bucket.count / maxScoreCount) * 0.6 : 0.1 }} /></div>
                                    <span className="stats-rating__count">{bucket.count}</span>
                                </div>
                            ))}
                            <div className="stats-rating__footer"><span>{stats.totalItems} total items</span><span>{stats.totalCompleted} completed</span></div>
                        </div>
                    </div>

                    <div className="stats-panel">
                        <h3 className="stats-panel__title">Items Added Per Year</h3>
                        <div className="stats-years">
                            {stats.yearsAdded.map(year => (
                                <div className="stats-years__row" key={year.year}>
                                    <span className="stats-years__label">{year.year}</span>
                                    <div className="stats-years__bar"><div className="stats-years__fill" style={{ width: `${(year.count / maxYearCount) * 100}%` }} /></div>
                                    <span className="stats-years__count">{year.count}</span>
                                </div>
                            ))}
                            {stats.yearsAdded.length === 0 && <p className="stats-empty">No items added yet.</p>}
                        </div>
                    </div>
                </div>

                <div className="stats-panel">
                    <h3 className="stats-panel__title">Insights</h3>
                    <div className="stats-insights">
                        <div className="stats-insight-card">
                            <div className="stats-insight-card__content">
                                <div className="stats-insight-card__label">Highest TMDB Score</div>
                                {stats.highestScored ? <>
                                    <div className="stats-insight-card__value">{stats.highestScored.vote_average}</div>
                                    <div className="stats-insight-card__sub">{stats.highestScored.title}</div>
                                </> : <div className="stats-insight-card__value">—</div>}
                            </div>
                        </div>
                        <div className="stats-insight-card">
                            <div className="stats-insight-card__content">
                                <div className="stats-insight-card__label">Lowest TMDB Score</div>
                                {stats.lowestScored ? <>
                                    <div className="stats-insight-card__value">{stats.lowestScored.vote_average}</div>
                                    <div className="stats-insight-card__sub">{stats.lowestScored.title}</div>
                                </> : <div className="stats-insight-card__value">—</div>}
                            </div>
                        </div>
                        <div className="stats-insight-card">
                            <div className="stats-insight-card__content">
                                <div className="stats-insight-card__label">Avg Episode Viewings Per Show</div>
                                <div className="stats-insight-card__value">{stats.avgEpisodesPerShow}</div>
                                <div className="stats-insight-card__sub">across {stats.totalTvShows} shows</div>
                            </div>
                        </div>
                        <div className="stats-insight-card">
                            <div className="stats-insight-card__content">
                                <div className="stats-insight-card__label">Avg Time Per Episode</div>
                                <div className="stats-insight-card__value">{stats.avgWatchTimePerEpisode > 0 ? `${stats.avgWatchTimePerEpisode}m` : '—'}</div>
                                <div className="stats-insight-card__sub">per episode</div>
                            </div>
                        </div>
                        <div className="stats-insight-card">
                            <div className="stats-insight-card__content">
                                <div className="stats-insight-card__label">Total TV Days Watching</div>
                                <div className="stats-insight-card__value">{stats.totalDaysWatching.toLocaleString()}</div>
                                <div className="stats-insight-card__sub">episode runtime, including logged replays</div>
                            </div>
                        </div>
                        <div className="stats-insight-card">
                            <div className="stats-insight-card__content">
                                <div className="stats-insight-card__label">This Month Completed</div>
                                <div className="stats-insight-card__value">{stats.thisMonthCompleted}</div>
                                <div className="stats-insight-card__sub">{stats.lastMonthCompleted > 0 ? `${stats.lastMonthCompleted} last month` : 'No completions last month'}</div>
                            </div>
                        </div>
                        <div className="stats-insight-card">
                            <div className="stats-insight-card__content">
                                <div className="stats-insight-card__label">Avg Progress (Watching)</div>
                                <div className="stats-insight-card__value">{stats.avgProgressInWatching}</div>
                                <div className="stats-insight-card__sub">episodes across {stats.totalWatching} shows</div>
                            </div>
                        </div>
                        <div className="stats-insight-card">
                            <div className="stats-insight-card__content">
                                <div className="stats-insight-card__label">Most Added Type</div>
                                <div className="stats-insight-card__value">{stats.mostAddedType || '—'}</div>
                                <div className="stats-insight-card__sub">in your library</div>
                            </div>
                        </div>
                    </div>

                    <section className="stats-panel stats-rewatch-panel" aria-labelledby="stats-rewatch-title">
                        <div className="stats-rewatch-panel__header">
                            <div>
                                <p className="stats-rewatch-panel__eyebrow">THE STORIES YOU RETURN TO</p>
                                <h2 className="stats-panel__title" id="stats-rewatch-title">Rewatch activity</h2>
                                <p className="stats-rewatch-panel__description">
                                    Replay entries stay separate from your original progress. Remove an individual entry here if it was logged by mistake.
                                </p>
                            </div>
                        </div>
                        {rewatchLoading ? (
                            <p className="stats-empty" aria-live="polite">Loading rewatch history…</p>
                        ) : rewatchError ? (
                            <p className="stats-error" role="alert">{rewatchError}</p>
                        ) : (
                            <>
                                <div className="stats-rewatch-summary">
                                    <div><strong>{stats.totalViewingEvents.toLocaleString()}</strong><span>Total recorded viewings</span></div>
                                    <div><strong>{stats.movieRewatchCount.toLocaleString()}</strong><span>Movie rewatches</span></div>
                                    <div><strong>{stats.episodeRewatchCount.toLocaleString()}</strong><span>TV episode replays</span></div>
                                    <div><strong>{stats.tvShowRewatchCount.toLocaleString()}</strong><span>Completed TV rewatches</span></div>
                                    <div><strong>{stats.rewatchedTitleCount.toLocaleString()}</strong><span>Titles revisited</span></div>
                                </div>
                                <div className="stats-rewatch-details">
                                    <div className="stats-rewatch-chart">
                                        <h3>Last 12 months</h3>
                                        <div className="stats-rewatch-chart__bars" role="img" aria-label="Rewatch events over the last 12 months">
                                            {stats.rewatchTimeline.map(month => (
                                                <div className="stats-rewatch-chart__month" key={month.key} title={`${month.label}: ${month.count} rewatch records`}>
                                                    <div className="stats-rewatch-chart__track">
                                                        <span style={{ height: `${(month.count / maxRewatchMonth) * 100}%` }} />
                                                    </div>
                                                    <small>{month.label}</small>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                    <div className="stats-rewatch-top">
                                        <h3>Most revisited</h3>
                                        {stats.topRewatched.length ? (
                                            <ol>
                                                {stats.topRewatched.map(item => (
                                                    <li key={item.mediaCatalogId}>
                                                        <span>{item.title}</span>
                                                        <small>
                                                            {[
                                                                item.movieCount ? `${item.movieCount} movie rewatches` : '',
                                                                item.episodeCount ? `${item.episodeCount} episode replays` : '',
                                                                item.tvShowCount ? `${item.tvShowCount} full-show rewatches` : ''
                                                            ].filter(Boolean).join(' · ')}
                                                        </small>
                                                    </li>
                                                ))}
                                            </ol>
                                        ) : <p className="stats-empty">Your rewatch favorites will show up here.</p>}
                                    </div>
                                </div>
                                <div className="stats-rewatch-history">
                                    <div className="stats-rewatch-history__heading">
                                        <h3>Recent entries</h3>
                                        <span>Remove individual mistakes</span>
                                    </div>
                                    {rewatchRemovalError && <p className="stats-error" role="alert">{rewatchRemovalError}</p>}
                                    {rewatchEvents.length ? (
                                        <ul>
                                            {rewatchEvents.slice(0, 20).map(event => (
                                                <li key={event.id}>
                                                    <div className="stats-rewatch-history__details">
                                                        <strong>{event.title}</strong>
                                                        <span>
                                                            {event.event_type === 'movie'
                                                                ? 'Movie rewatch'
                                                                : event.event_type === 'tv_show'
                                                                    ? 'Completed TV rewatch'
                                                                    : `Episode replay${event.season_number != null && event.episode_number != null
                                                                        ? ` · S${String(event.season_number).padStart(2, '0')}E${String(event.episode_number).padStart(2, '0')}`
                                                                        : ''}`}
                                                        </span>
                                                        <time dateTime={event.watched_at}>{new Date(event.watched_at).toLocaleDateString()}</time>
                                                    </div>
                                                    <button
                                                        type="button"
                                                        className="stats-rewatch-history__remove"
                                                        onClick={() => {
                                                            setRewatchRemovalError(null)
                                                            setRewatchToRemove(event)
                                                        }}
                                                    >
                                                        Remove
                                                    </button>
                                                </li>
                                            ))}
                                        </ul>
                                    ) : <p className="stats-empty">No rewatch entries have been logged yet.</p>}
                                </div>
                            </>
                        )}
                    </section>
                </div>
                {rewatchToRemove && (
                    <ConfirmModal
                        isOpen={true}
                        title="Remove Rewatch Entry"
                        message={`${rewatchRemovalError ? `${rewatchRemovalError} ` : ''}Remove this ${rewatchToRemove.event_type === 'movie'
                            ? 'movie rewatch'
                            : rewatchToRemove.event_type === 'tv_show'
                                ? 'completed TV rewatch'
                                : 'episode replay'} for ${rewatchToRemove.title}? This also removes its contribution from your statistics and Finished profile cards.`}
                        onConfirm={() => { void handleRemoveRewatch() }}
                        onCancel={() => setRewatchToRemove(null)}
                        confirmText="Remove Entry"
                        cancelText="Keep Entry"
                        confirmColor="danger"
                        confirmLoading={rewatchRemovalLoading}
                    />
                )}
            </div>
        </div>
    )
}

export default Statistics
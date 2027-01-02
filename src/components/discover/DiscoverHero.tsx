import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
    Bookmark,
    ChevronLeft,
    ChevronRight,
    Clapperboard,
    Eye,
    EyeOff,
    Info,
} from 'lucide-react'
import { useTrending, type TrendingItem } from '../../hooks/useTrending'
import { getBackdropUrl, getMovieDetails, getTVDetails, imageUrl } from '../../services/tmdbService'
import { getCachedOrFetch } from '../../services/cacheService'
import useDiscoverStore, { mediaKey, useDiscoverActions, useDiscoverWatchlistIds } from '../../stores/discoverStore'
import AddToListButton from '../media/AddToListButton'
import ShareButton from '../media/ShareButton'
import { useLibraryStore } from '../../stores/useLibraryStore'
import useDetailModalStore from '../../stores/detailModalStore'

import { useAuthStore } from '../../stores/useAuthStore'
import useAddToListStore from '../../stores/addToListStore'
import { invalidateUserCache } from '../../services/cacheService'
import { markShowAsFullyWatched, removeAllWatchedEpisodes } from '../../services/watchlistService'
import { launchCosmicConfetti } from '../../utils/cosmicConfetti'
import ConfirmModal from '../modals/ConfirmModal'
import { useShowStremioButton } from '../../hooks/useShowStremioButton'
import { useShowLetterboxButton } from '../../hooks/useShowLetterboxButton'
import { useShowTmdbButton } from '../../hooks/useShowTmdbButton'
import { openInStremio, createMovieDeepLink, createTVDeepLink } from '../../utils/stremioUtils'
import stremioIcon from '../../assets/stremio-logo-icon-only-fullcolor.svg'
import tmdbLogo from '../../assets/CompactTMDB.svg'
import letterboxdIcon from '../../assets/letterboxd-decal-dots-pos-rgb-500px.png'

const openExternal = (url: string) => {
    const a = document.createElement('a')
    a.href = url
    a.target = '_blank'
    a.rel = 'noopener noreferrer'
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
}

const ROTATION_MS = 7000
const CROSSFADE_MS = 900
const BACKDROP_SIZE = 'original'



type ConfirmAction = { type: 'remove-watchlist' | 'unmark-watched'; item: TrendingItem } | null

type HeroDetails = {
    key: string
    title: string
    overview: string
    year: string
    rating: string | null
    logoPath: string | null
    genres: { id: number; name: string }[]
    runtime: string | null
    seasons: number | null
    ageRating: string | null
    ageRatingTooltip: string | null
    trailerKey: string | null
    imdbId: string | null
}

const formatRuntime = (minutes?: number | null): string | null => {
    if (!minutes) return null
    const h = Math.floor(minutes / 60)
    const m = minutes % 60
    return h > 0 ? `${h}h ${m}m` : `${m}m`
}

type DetailsLike = {
    title?: string
    name?: string
    overview?: string
    release_date?: string
    first_air_date?: string
    vote_average?: number
    runtime?: number | null
    number_of_seasons?: number
    genres?: { id: number; name: string }[]
    images?: { logos?: { file_path: string }[] }
    release_dates?: { results?: { iso_3166_1: string; release_dates?: { certification?: string }[] }[] }
    content_ratings?: { results?: { iso_3166_1: string; rating?: string }[] }
    external_ids?: { imdb_id?: string }
    videos?: { results?: { type?: string; site?: string; key?: string }[] }
}

const getMovieCertification = (details: DetailsLike | null | undefined): { rating: string | null; tooltip: string | null } => {
    const results = details?.release_dates?.results
    if (!Array.isArray(results)) return { rating: null, tooltip: null }
    const us = results.find((r) => r?.iso_3166_1 === 'US')
    const entry = Array.isArray(us?.release_dates) ? us.release_dates.find((r) => r?.certification) : null
    const rating = entry?.certification || null
    return { rating, tooltip: rating }
}

const getTvCertification = (details: DetailsLike | null | undefined): { rating: string | null; tooltip: string | null } => {
    const results = details?.content_ratings?.results
    if (!Array.isArray(results)) return { rating: null, tooltip: null }
    const us = results.find((r) => r?.iso_3166_1 === 'US')
    const rating = us?.rating || null
    return { rating, tooltip: rating }
}

const mapHeroDetails = (item: TrendingItem, details: DetailsLike | null | undefined): HeroDetails => {
    const key = mediaKey(item.media_type, item.id)
    const title = (item.media_type === 'movie' ? details?.title : details?.name) || item.title || item.name || ''
    const yearRaw = (item.media_type === 'movie' ? details?.release_date : details?.first_air_date) || item.release_date || item.first_air_date || ''
    const year = item.media_type === 'tv' && yearRaw ? `${yearRaw.slice(0, 4)}-` : yearRaw.slice(0, 4)
    const ratingNum = typeof details?.vote_average === 'number' ? details.vote_average : item.vote_average
    const cert = item.media_type === 'movie' ? getMovieCertification(details) : getTvCertification(details)
    const trailer = details?.videos?.results?.find((v) => v?.type === 'Trailer' && v?.site === 'YouTube')

    return {
        key,
        title,
        overview: details?.overview || item.overview || '',
        year,
        rating: typeof ratingNum === 'number' && ratingNum > 0 ? ratingNum.toFixed(1) : null,
        logoPath: details?.images?.logos?.[0]?.file_path ?? null,
        genres: Array.isArray(details?.genres) ? details.genres.slice(0, 3) : [],
        runtime: item.media_type === 'movie' ? formatRuntime(details?.runtime) : null,
        seasons: item.media_type === 'tv' ? (details?.number_of_seasons ?? null) : null,
        ageRating: cert.rating,
        ageRatingTooltip: cert.tooltip,
        trailerKey: trailer?.key ?? null,
        imdbId: details?.external_ids?.imdb_id ?? null,
    }
}

const DiscoverHero: React.FC = () => {
    const { items, loading } = useTrending()
    const [activeIndex, setActiveIndex] = useState(0)
    const [outgoing, setOutgoing] = useState<{ key: string; url: string } | null>(null)
    const [paused, setPaused] = useState(false)
    const [inView, setInView] = useState(true)
    const [tabVisible, setTabVisible] = useState(() => !document.hidden)
    const [reducedMotion, setReducedMotion] = useState(() =>
        window.matchMedia('(prefers-reduced-motion: reduce)').matches
    )
    const [busy, setBusy] = useState(false)
    const [confirmAction, setConfirmAction] = useState<ConfirmAction>(null)
    const [heroError, setHeroError] = useState<string | null>(null)
    const [detailsForKey, setDetailsForKey] = useState<HeroDetails | null>(null)
    const [loadedLogoKey, setLoadedLogoKey] = useState<string | null>(null)
    const [backdropLoadedKey, setBackdropLoadedKey] = useState<string | null>(null)

    const heroRef = useRef<HTMLElement | null>(null)
    const previousIndexRef = useRef(0)
    const loadedUrlsRef = useRef(new Set<string>())
    const lastReadyRef = useRef<{ key: string; details: HeroDetails; backdrop: string | null } | null>(null)

    const preloadImage = useCallback((url: string | null | undefined): Promise<void> => {
        if (!url || loadedUrlsRef.current.has(url)) return Promise.resolve()
        return new Promise((resolve) => {
            const img = new Image()
            img.decoding = 'async'
            img.onload = () => { loadedUrlsRef.current.add(url); resolve() }
            img.onerror = () => { loadedUrlsRef.current.add(url); resolve() }
            img.src = url
        })
    }, [])

    const user = useAuthStore((state) => state.user)
    const watchlistIds = useDiscoverWatchlistIds()
    const discoverActions = useDiscoverActions()
    const libraryItem = useLibraryStore((state) => {
        const active = items[activeIndex]
        if (!active) return null
        return state.allItems.find(
            (entry) => entry.tmdb_id === active.id && entry.media_type === active.media_type
        ) ?? null
    })
    const isModalOpen = useDetailModalStore((state) => state.isOpen)
    const addToListOpen = useAddToListStore((state) => state.item !== null)
    const { showStremioButton, loading: stremioLoading } = useShowStremioButton()
    const { showLetterboxButton, loading: letterboxLoading } = useShowLetterboxButton()
    const { showTmdbButton, loading: tmdbLoading } = useShowTmdbButton()

    const active = items[activeIndex] ?? null
    const activeKey = active ? mediaKey(active.media_type, active.id) : ''
    const inWatchlist = active ? watchlistIds.has(activeKey) || Boolean(libraryItem) : false
    const isFullyWatched = Boolean(
        libraryItem && (libraryItem.status === 'completed' || libraryItem.status === 'caught_up')
    )
    const activeDetails = detailsForKey?.key === activeKey ? detailsForKey : null
    const activeBackdrop = active ? getBackdropUrl(active.backdrop_path, BACKDROP_SIZE) : null

    const detailsReady = activeDetails != null
    const backdropReady = !activeBackdrop || backdropLoadedKey === activeKey
    const logoReady = !activeDetails?.logoPath || loadedLogoKey === activeKey
    const slideReady = detailsReady && backdropReady && logoReady

    if (slideReady && activeDetails) {
        lastReadyRef.current = { key: activeKey, details: activeDetails, backdrop: activeBackdrop }
    }
    const shown = (slideReady && activeDetails)
        ? { key: activeKey, details: activeDetails, backdrop: activeBackdrop }
        : lastReadyRef.current

    const details = shown?.details ?? activeDetails ?? null
    const displayKey = shown?.key ?? activeKey
    // const displayBackdrop = shown?.backdrop ?? activeBackdrop

    const title = details?.title || active?.title || active?.name || ''
    const year = details?.year || active?.release_date?.slice(0, 4) || active?.first_air_date?.slice(0, 4) || ''
    const rating = details?.rating ?? (typeof active?.vote_average === 'number' && active.vote_average > 0 ? active.vote_average.toFixed(1) : null)
    const addToListMedia = useMemo(() => {
        if (!active) return null
        return {
            id: active.id,
            media_type: active.media_type,
            title: active.title,
            name: active.name,
            poster_path: active.poster_path,
            overview: active.overview,
            vote_average: active.vote_average,
            release_date: active.release_date,
            first_air_date: active.first_air_date,
        }
    }, [active])

    const shareUrl = active
        ? new URL(`/${active.media_type === 'movie' ? 'movie' : 'tv'}/${active.id}`, window.location.origin).toString()
        : window.location.href
    const trailerKey = details?.trailerKey ?? null

    // Let the navbar go fully transparent only while the hero occupies the top
    // of the viewport. Once the user scrolls past it, restore the normal navbar.
    useEffect(() => {
        useDiscoverStore.getState().setHeroVisible(inView)
    }, [inView])

    useEffect(() => {
        return () => useDiscoverStore.getState().setHeroVisible(false)
    }, [])

    // Track previous index (kept for potential future use; outgoing is set at transition time).
    useEffect(() => {
        previousIndexRef.current = activeIndex
    }, [activeIndex])

    const fetchDetails = useCallback(async (item: TrendingItem): Promise<HeroDetails> => {
        const key = mediaKey(item.media_type, item.id)
        return getCachedOrFetch('discover-hero-details', key, async () => {
            const raw = item.media_type === 'movie'
                ? await getMovieDetails(item.id)
                : await getTVDetails(item.id)
            return mapHeroDetails(item, raw as unknown as DetailsLike)
        }, { ttl: 30 * 60 * 1000, staleWhileRevalidate: true })
    }, [])

    // Fetch full details for the active title (logo/meta/genres/overview like detail pages).
    useEffect(() => {
        if (!active) return
        let cancelled = false
        void fetchDetails(active)
            .then((mapped) => {
                if (!cancelled) setDetailsForKey(mapped)
            })
            .catch(() => {
                if (!cancelled) {
                    setDetailsForKey({
                        key: mediaKey(active.media_type, active.id),
                        title: active.title || active.name || '',
                        overview: active.overview || '',
                        year: (active.release_date || active.first_air_date || '').slice(0, 4),
                        rating: typeof active.vote_average === 'number' && active.vote_average > 0 ? active.vote_average.toFixed(1) : null,
                        logoPath: null,
                        genres: [],
                        runtime: null,
                        seasons: null,
                        ageRating: null,
                        ageRatingTooltip: null,
                        trailerKey: null,
                        imdbId: null,
                    })
                }
            })
        return () => { cancelled = true }
    }, [active, fetchDetails])

    const logoPath = details?.logoPath ?? null

    // Preload logo via JS so slideReady doesn't deadlock (logo img is inside gated content).
    useEffect(() => {
        if (!detailsReady || !activeDetails?.logoPath) return
        const url = imageUrl(activeDetails.logoPath, 'w500')
        let cancelled = false
        void preloadImage(url).then(() => {
            if (!cancelled) setLoadedLogoKey(activeKey)
        })
        return () => { cancelled = true }
    }, [detailsReady, activeDetails?.logoPath, activeKey, preloadImage])

    // Clear outgoing once the new slide is ready (keeps the crossfade smooth).
    useEffect(() => {
        if (outgoing && slideReady) {
            const timer = window.setTimeout(() => setOutgoing(null), CROSSFADE_MS)
            return () => window.clearTimeout(timer)
        }
    }, [outgoing, slideReady])

    // Preload next backdrop + details/logo so the next slide is ready.
    useEffect(() => {
        if (items.length < 2) return
        const next = items[(activeIndex + 1) % items.length]
        preloadImage(getBackdropUrl(next.backdrop_path, BACKDROP_SIZE))
        void fetchDetails(next)
            .then((mapped) => {
                if (mapped.logoPath) preloadImage(imageUrl(mapped.logoPath, 'w500'))
            })
            .catch(() => {})
    }, [items, activeIndex, preloadImage, fetchDetails])

    // Ensure the active logo image is loaded.
    useEffect(() => {
        if (logoPath) preloadImage(imageUrl(logoPath, 'w500'))
    }, [logoPath, preloadImage])

    // Pause rotation when the hero leaves the viewport.
    useEffect(() => {
        if (!heroRef.current) return
        const observer = new IntersectionObserver(
            ([entry]) => setInView(entry.isIntersecting),
            { threshold: 0.05 }
        )
        observer.observe(heroRef.current)
        return () => observer.disconnect()
    }, [loading])

    useEffect(() => {
        const onVisibility = () => setTabVisible(!document.hidden)
        document.addEventListener('visibilitychange', onVisibility)
        return () => document.removeEventListener('visibilitychange', onVisibility)
    }, [])

    useEffect(() => {
        const query = window.matchMedia('(prefers-reduced-motion: reduce)')
        const onChange = () => setReducedMotion(query.matches)
        query.addEventListener('change', onChange)
        return () => query.removeEventListener('change', onChange)
    }, [])

    const canRotate =
        items.length > 1 &&
        !paused &&
        inView &&
        tabVisible &&
        !isModalOpen &&
        !addToListOpen &&
        !confirmAction &&
        !reducedMotion

    useEffect(() => {
        if (!canRotate) return
        let cancelled = false
        let retryTimer: number | undefined

        const tryAdvance = async () => {
            if (cancelled) return
            const nextIndex = (activeIndex + 1) % items.length
            const next = items[nextIndex]
            if (!next) {
                setActiveIndex(nextIndex)
                return
            }
            const nextBackdrop = getBackdropUrl(next.backdrop_path, BACKDROP_SIZE)

            // Wait for the next backdrop before switching.
            if (nextBackdrop && !loadedUrlsRef.current.has(nextBackdrop)) {
                preloadImage(nextBackdrop)
                retryTimer = window.setTimeout(() => { void tryAdvance() }, 250)
                return
            }

            // Ensure details and logo are ready so the swap is smooth (no content flash).
            try {
                const mapped = await fetchDetails(next)
                if (cancelled) return
                if (mapped.logoPath) {
                    const logoUrl = imageUrl(mapped.logoPath, 'w500')
                    if (logoUrl && !loadedUrlsRef.current.has(logoUrl)) {
                        await preloadImage(logoUrl)
                        if (cancelled) return
                    }
                }
                // Pre-seed state so the next render can swap cleanly in one step.
                setDetailsForKey(mapped)
                if (mapped.logoPath) setLoadedLogoKey(mediaKey(next.media_type, next.id))
            } catch {
                // Fall through and switch anyway; the UI keeps showing the previous slide until ready.
            }

            if (!cancelled) {
                const current = items[activeIndex]
                const currentBackdrop = current ? getBackdropUrl(current.backdrop_path, BACKDROP_SIZE) : null
                if (currentBackdrop) setOutgoing({ key: mediaKey(current.media_type, current.id), url: currentBackdrop })
                setActiveIndex(nextIndex)
            }
        }

        const timer = window.setTimeout(() => { void tryAdvance() }, ROTATION_MS)
        return () => {
            cancelled = true
            window.clearTimeout(timer)
            if (retryTimer) window.clearTimeout(retryTimer)
        }
    }, [canRotate, activeIndex, items, preloadImage, fetchDetails])

    const selectIndex = useCallback((index: number) => {
        const nextIndex = ((index % items.length) + items.length) % items.length
        if (nextIndex === activeIndex || items.length === 0) return
        const next = items[nextIndex]
        const current = items[activeIndex]
        if (current) {
            const currentBackdrop = getBackdropUrl(current.backdrop_path, BACKDROP_SIZE)
            if (currentBackdrop) setOutgoing({ key: mediaKey(current.media_type, current.id), url: currentBackdrop })
        }
        if (next) {
            preloadImage(getBackdropUrl(next.backdrop_path, BACKDROP_SIZE))
            void fetchDetails(next).then((mapped) => {
                if (mapped.logoPath) {
                    const logoUrl = imageUrl(mapped.logoPath, 'w500')
                    void preloadImage(logoUrl).then(() => {
                        setLoadedLogoKey(mediaKey(next.media_type, next.id))
                    })
                }
                setDetailsForKey(mapped)
            }).catch(() => {})
        }
        setActiveIndex(nextIndex)
    }, [activeIndex, items, preloadImage, fetchDetails])

    const handleSave = useCallback(async () => {
        if (!active || busy) return
        setHeroError(null)
        if (inWatchlist) {
            setConfirmAction({ type: 'remove-watchlist', item: active })
            return
        }
        setBusy(true)
        try {
            await discoverActions.addToWatchlist(active.id, active)
        } catch (err) {
            console.error('[DiscoverHero] Failed to save:', err)
            setHeroError('Could not update your watchlist. Please try again.')
        } finally {
            setBusy(false)
        }
    }, [active, busy, inWatchlist, discoverActions])

    const addToLibraryAndGetId = useCallback(async (item: TrendingItem): Promise<string | null> => {
        if (!user) return null
        const id = crypto.randomUUID()
        await useLibraryStore.getState().addItem({
            id,
            user_id: user.id,
            media_type: item.media_type,
            tmdb_id: item.id,
            title: item.title || item.name || '',
            poster_path: item.poster_path || undefined,
            overview: item.overview || undefined,
            release_date: item.release_date || item.first_air_date || undefined,
            vote_average: item.vote_average || undefined,
            status: 'planning',
            added_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
        })
        return id
    }, [user])

    const handleWatched = useCallback(async () => {
        if (!active || busy) return
        setHeroError(null)
        if (libraryItem && isFullyWatched) {
            setConfirmAction({ type: 'unmark-watched', item: active })
            return
        }
        setBusy(true)
        try {
            if (!libraryItem) {
                const newId = await addToLibraryAndGetId(active)
                if (!newId) throw new Error('Could not add to watchlist')
                if (active.media_type === 'tv') {
                    await markShowAsFullyWatched(newId, active.id, { awaitPersist: true })
                } else {
                    await useLibraryStore.getState().updateStatus(newId, 'completed')
                }
                launchCosmicConfetti()
                await invalidateUserCache()
                await useLibraryStore.getState().refreshItem(newId)
            } else if (active.media_type === 'tv') {
                await markShowAsFullyWatched(libraryItem.id, active.id, { awaitPersist: true })
                launchCosmicConfetti()
                await invalidateUserCache()
                await useLibraryStore.getState().refreshItem(libraryItem.id)
            } else {
                await useLibraryStore.getState().updateStatus(libraryItem.id, 'completed')
                launchCosmicConfetti()
                await invalidateUserCache()
            }
        } catch (err) {
            console.error('[DiscoverHero] Failed to mark as watched:', err)
            setHeroError('Could not update watched status. Please try again.')
        } finally {
            setBusy(false)
        }
    }, [active, busy, libraryItem, isFullyWatched, addToLibraryAndGetId])

    const handleConfirm = useCallback(async () => {
        if (!confirmAction) return
        const { type, item } = confirmAction
        setBusy(true)
        setHeroError(null)
        try {
            if (type === 'remove-watchlist') {
                await discoverActions.removeFromWatchlist(item.id, item.media_type)
            } else if (libraryItem) {
                if (item.media_type === 'tv') {
                    const success = await removeAllWatchedEpisodes(libraryItem.id)
                    if (!success) throw new Error('Failed to unmark all episodes')
                    await useLibraryStore.getState().refreshItem(libraryItem.id)
                } else {
                    await useLibraryStore.getState().updateStatus(libraryItem.id, 'planning')
                }
                await invalidateUserCache()
            }
            setConfirmAction(null)
        } catch (err) {
            console.error('[DiscoverHero] Confirm action failed:', err)
            setHeroError('Something went wrong. Please try again.')
            setConfirmAction(null)
        } finally {
            setBusy(false)
        }
    }, [confirmAction, discoverActions, libraryItem])

    const handleOpenDetails = useCallback(() => {
        if (!active) return
        useDetailModalStore.getState().open(active.media_type, active.id)
    }, [active])

    // Only pause on interactive controls — if the whole viewport counted as
    // hover, a resting cursor would stop auto-rotation on desktop.
    const pauseHandlers = {
        onMouseEnter: () => setPaused(true),
        onMouseLeave: () => setPaused(false),
        onFocusCapture: () => setPaused(true),
        onBlurCapture: (event: React.FocusEvent<HTMLElement>) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setPaused(false)
        },
    }

    if (loading && items.length === 0) {
        return (
            <section className="discover-hero discover-hero--loading" ref={heroRef} aria-label="Trending">
                <div className="discover-hero__skeleton" />
            </section>
        )
    }

    if (!active) return null

    return (
        <section className="discover-hero" ref={heroRef} aria-label="Trending now">
            <div className="discover-hero__backdrops" aria-hidden="true">
                {activeBackdrop && backdropLoadedKey !== activeKey && (
                    <img
                        src={activeBackdrop}
                        alt=""
                        style={{ display: 'none' }}
                        onLoad={() => setBackdropLoadedKey(activeKey)}
                        onError={() => setBackdropLoadedKey(activeKey)}
                    />
                )}
                {outgoing && (
                    <div
                        key={`out-${outgoing.key}`}
                        className="discover-hero__backdrop"
                        style={{ backgroundImage: `url("${outgoing.url}")` }}
                    />
                )}
                {slideReady && activeBackdrop && (
                    <div
                        key={`in-${activeKey}`}
                        className={`discover-hero__backdrop${outgoing ? ' discover-hero__backdrop--enter' : ''}`}
                        style={{ backgroundImage: `url("${activeBackdrop}")` }}
                    />
                )}
                <div className="discover-hero__overlay" />
            </div>

            <div className="discover-hero__content detail-page__left">
                <div className="detail-page__title-section">
                    <div className="detail-page__logo-section discover-hero__logo-section">
                        {logoPath ? (
                            <img
                                key={`logo-${displayKey}`}
                                className={`detail-page__logo discover-hero__logo${loadedLogoKey === displayKey ? ' is-loaded' : ''}`}
                                src={imageUrl(logoPath, 'w500') ?? ''}
                                alt={title}
                                decoding="async"
                                onLoad={() => setLoadedLogoKey(displayKey)}
                                onError={() => setLoadedLogoKey(displayKey)}
                            />
                        ) : (
                            <h1 className="detail-page__title discover-hero__title" key={`title-${displayKey}`}>{title}</h1>
                        )}
                    </div>

                    <div className="detail-page__meta discover-hero__meta">
                        {year && <span className="detail-page__year">{year}</span>}
                        {details?.seasons ? (
                            <span className="detail-page__seasons">{details.seasons} {details.seasons === 1 ? 'Season' : 'Seasons'}</span>
                        ) : details?.runtime ? (
                            <span className="detail-page__runtime">{details.runtime}</span>
                        ) : null}
                        {rating && (
                            <span className="detail-page__rating" aria-label={`Rating: ${rating} out of 10`}>
                                <span aria-hidden="true">★</span> {rating}
                            </span>
                        )}
                        {details?.ageRating && (
                            <span className="detail-page__age-rating" data-tooltip={details.ageRatingTooltip || details.ageRating}>
                                {details.ageRating}
                            </span>
                        )}
                    </div>

                    <div className="detail-page__genres discover-hero__genres">
                        {(details?.genres ?? []).map((g) => (
                            <span key={g.id} className="detail-page__genre">{g.name}</span>
                        ))}
                    </div>
                </div>

                <div className="detail-page__overview-section discover-hero__overview-section">
                    {(details?.overview || active.overview) && (
                        <>
                            <h2 className="detail-page__section-title">Description</h2>
                            <p className="detail-page__overview discover-hero__overview" key={`overview-${displayKey}`}>
                                {details?.overview || active.overview}
                            </p>
                        </>
                    )}
                    <div className="detail-page__actions" {...pauseHandlers}>
                        <button
                            className="detail-page__icon-btn"
                            onClick={() => void handleSave()}
                            disabled={busy}
                            title={inWatchlist ? 'Remove from Watchlist' : 'Add to Watchlist'}
                            aria-label={inWatchlist ? 'Remove from Watchlist' : 'Add to Watchlist'}
                        >
                            <Bookmark size={18} color={inWatchlist ? '#68ffae' : '#fff'} fill={inWatchlist ? '#68ffae' : 'none'} />
                        </button>
                        <button
                            className="detail-page__icon-btn"
                            onClick={() => void handleWatched()}
                            disabled={busy}
                            title={isFullyWatched ? 'Mark as Unwatched' : 'Mark as Watched'}
                            aria-label={isFullyWatched ? 'Mark as Unwatched' : 'Mark as Watched'}
                        >
                            {isFullyWatched ? <EyeOff size={18} /> : <Eye size={18} />}
                        </button>
                        {addToListMedia && <AddToListButton item={addToListMedia} />}
                        {trailerKey && (
                            <button
                                className="detail-page__icon-btn"
                                onClick={() => openExternal(`https://www.youtube.com/watch?v=${trailerKey}`)}
                                title="Watch Trailer"
                                aria-label="Watch Trailer"
                            >
                                <Clapperboard size={18} />
                            </button>
                        )}
                        <ShareButton
                            url={shareUrl}
                            title={`${title} on Track1st`}
                            text={`I found ${title} on Track1st. Add it to your watchlist and see if it belongs in your next movie night.`}
                        />
                        <button
                            className="detail-page__icon-btn"
                            onClick={handleOpenDetails}
                            title="View details"
                            aria-label="View details"
                        >
                            <Info size={18} />
                        </button>
                        <div className="detail-page__actions-spacer" />
                        {showStremioButton && !stremioLoading && active && (
                            <button
                                className="detail-page__icon-btn"
                                onClick={() => {
                                    const link = active.media_type === 'movie'
                                        ? createMovieDeepLink(active.id, details?.imdbId ?? undefined)
                                        : createTVDeepLink(active.id, details?.imdbId ?? undefined)
                                    openInStremio(link)
                                }}
                                title="Open in Stremio"
                                aria-label="Open in Stremio"
                            >
                                <img src={stremioIcon} alt="Stremio" className="detail-page__stremio-logo" />
                            </button>
                        )}
                        {showLetterboxButton && !letterboxLoading && active?.media_type === 'movie' && (
                            <button
                                className="detail-page__icon-btn detail-page__icon-btn--letterbox"
                                onClick={() => {
                                    if (details?.imdbId) {
                                        openExternal(`https://letterboxd.com/imdb/${details.imdbId}/`)
                                    } else {
                                        const slug = title
                                            .toLowerCase()
                                            .replace(/[^a-z0-9]+/g, '-')
                                            .replace(/^-+|-+$/g, '')
                                        openExternal(`https://letterboxd.com/film/${slug}/`)
                                    }
                                }}
                                title="Open in Letterbox"
                                aria-label="Open in Letterbox"
                            >
                                <img src={letterboxdIcon} alt="Letterboxd" className="detail-page__letterbox-logo" />
                            </button>
                        )}
                        {showTmdbButton && !tmdbLoading && active && (
                            <button
                                className="detail-page__icon-btn detail-page__icon-btn--tmdb"
                                onClick={() => openExternal(`https://www.themoviedb.org/${active.media_type === 'movie' ? 'movie' : 'tv'}/${active.id}`)}
                                title="Open on TMDB"
                                aria-label="Open on TMDB"
                            >
                                <img src={tmdbLogo} alt="TMDB" className="detail-page__tmdb-logo" />
                            </button>
                        )}
                    </div>

                    {heroError && <p className="discover-hero__error" role="alert">{heroError}</p>}

                    <div className="discover-hero__controls" {...pauseHandlers}>
                        <button
                            className="discover-hero__arrow"
                            onClick={() => selectIndex(activeIndex - 1)}
                            aria-label="Previous trending title"
                            title="Previous"
                        >
                            <ChevronLeft size={20} />
                        </button>
                        <div className="discover-hero__dots" role="tablist" aria-label="Trending items">
                            {items.map((item, index) => (
                                <button
                                    key={mediaKey(item.media_type, item.id)}
                                    className={`discover-hero__dot${index === activeIndex ? ' discover-hero__dot--active' : ''}`}
                                    onClick={() => selectIndex(index)}
                                    aria-label={item.title || item.name}
                                    aria-selected={index === activeIndex}
                                    role="tab"
                                />
                            ))}
                        </div>
                        <button
                            className="discover-hero__arrow"
                            onClick={() => selectIndex(activeIndex + 1)}
                            aria-label="Next trending title"
                            title="Next"
                        >
                            <ChevronRight size={20} />
                        </button>
                    </div>
                </div>
            </div>

            {confirmAction && (
                <ConfirmModal
                    isOpen={true}
                    title={confirmAction.type === 'remove-watchlist' ? 'Remove from Watchlist' : 'Mark as Unwatched'}
                    message={
                        confirmAction.type === 'remove-watchlist'
                            ? `Are you sure you want to remove "${confirmAction.item.title || confirmAction.item.name}" from your watchlist?`
                            : confirmAction.item.media_type === 'tv'
                                ? 'Are you sure you want to mark all episodes as unwatched?'
                                : `Are you sure you want to mark "${confirmAction.item.title || confirmAction.item.name}" as unwatched?`
                    }
                    onConfirm={() => void handleConfirm()}
                    onCancel={() => setConfirmAction(null)}
                    confirmText={confirmAction.type === 'remove-watchlist' ? 'Remove' : 'Unmark'}
                    cancelText="Cancel"
                    confirmColor="danger"
                    confirmLoading={busy}
                />
            )}
        </section>
    )
}

export default React.memo(DiscoverHero)

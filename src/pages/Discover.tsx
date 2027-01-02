import React, {
    useEffect,
    useCallback,
    useState,
    memo,
} from 'react'
import { useLocation } from 'react-router-dom'
import { useSearch } from '../hooks/useSearch'
import { usePageTitle } from '../hooks/usePageTitle'
import { useMediaCardIcons } from '../hooks/useMediaCardIcons'
import useDiscoverStore, { useDiscoverFilters, useDiscoverLoading, useDiscoverActions, useDiscoverWatchlistIds, useDiscoverShowAdded, useDiscoverResults, mediaKey } from '../stores/discoverStore'
import MediaCard from '../components/media/MediaCard'
import DiscoverHero from '../components/discover/DiscoverHero'
import ConfirmModal from '../components/modals/ConfirmModal'
import type { TMDBResult } from '../types'
import { VirtuosoGrid } from 'react-virtuoso'
import { useMobile } from '../contexts/useMobile'

// Memoized item renderer to prevent re-mounts during scroll
const DiscoverCard = memo(({ item, onAdd, isInWatchlist, showIcons }: { 
    item: TMDBResult
    onAdd: (item: TMDBResult) => void
    isInWatchlist: boolean
    showIcons: boolean
}) => (
    <MediaCard
        item={item}
        compact={item.media_type === "person"}
        onAdd={onAdd}
        isInWatchlist={isInWatchlist}
        showIcons={showIcons}
    />
))


const Discover: React.FC = () => {
    const location = useLocation()
    usePageTitle('Track1st - Discover')
    const isVisible = location.pathname === '/' || location.pathname === '/Discover'

    // Store selectors
    const results = useDiscoverResults()
    const filters = useDiscoverFilters()
    const loading = useDiscoverLoading()
    const actions = useDiscoverActions()
    const watchlistIds = useDiscoverWatchlistIds()
    const showAdded = useDiscoverShowAdded()

    const { committedQuery } = useSearch()
    const { isMobile } = useMobile()
    const { showIcons } = useMediaCardIcons()

    const showHero =
        !filters.query &&
        filters.mediaType === 'all' &&
        filters.sortBy === 'popularity.desc' &&
        filters.selectedGenres.length === 0 &&
        filters.yearFrom === null &&
        filters.yearTo === null

    // Compute visible results locally to ensure it is always in sync with results and filters
    const visibleResults = React.useMemo(() => {
        const base = showAdded || filters.mediaType === 'person'
            ? [...results]
            : results.filter(item => !watchlistIds.has(mediaKey(item.media_type, item.id)))
        // During search, keep titles without a poster (or profile image for
        // people) at the end so the grid looks intentional instead of showing
        // no-poster placeholders scattered among real posters.
        if (filters.query) {
            return base.sort((a, b) => {
                const aNoPoster = !a.poster_path && !a.profile_path
                const bNoPoster = !b.poster_path && !b.profile_path
                if (aNoPoster === bNoPoster) return 0
                return aNoPoster ? 1 : -1
            })
        }
        return base
    }, [results, watchlistIds, showAdded, filters.mediaType, filters.query])

    // State for confirmation modal when removing from watchlist
    const [removeConfirmItem, setRemoveConfirmItem] = useState<TMDBResult | null>(null)

    const previousShowHero = React.useRef(showHero)
    useEffect(() => {
        if (previousShowHero.current !== showHero) {
            window.scrollTo({ top: 0, behavior: 'instant' })
        }
        previousShowHero.current = showHero
    }, [showHero])

    

    // Search is now handled globally via navbar
    // const [searchInput, setSearchInput] = useState(filters.query)
    
    // Fetch genres and watchlist IDs on mount
    useEffect(() => {
        useDiscoverStore.getState().fetchGenres()
        useDiscoverStore.getState().fetchWatchlistIds()
    }, [])

    useEffect(() => {
        // Clear session added IDs when media type changes
        actions.setSessionAddedIds(new Set())
        // Load the first few pages on mount so results appear fast and the
        // early screens are free of scroll-triggered appends; the rest is
        // fetched lazily as the user scrolls (rangeChanged fetches more pages).
        actions.loadInitialPages(3)
    }, [filters.mediaType, filters.sortBy, filters.selectedGenres, filters.yearFrom, filters.yearTo, actions])
    
    // Sync global search with discover store
    useEffect(() => {
        if (committedQuery !== filters.query) {
            actions.setQuery(committedQuery)
            actions.fetchData(1)
        }
    }, [committedQuery, filters.query, actions])

    const handleAddToWatchlist = useCallback(
    (item: TMDBResult) => {
        if (watchlistIds.has(mediaKey(item.media_type, item.id))) {
            setRemoveConfirmItem(item);
        } else {
            actions.addToWatchlist(item.id, item);
            const currentSessionIds = useDiscoverStore.getState().sessionAddedIds
            actions.setSessionAddedIds(new Set(currentSessionIds).add(item.id));

        }
    },
    [actions, watchlistIds]
);

    const handleConfirmRemove = useCallback(() => {
    if (!removeConfirmItem) return;

    actions.removeFromWatchlist(removeConfirmItem.id, removeConfirmItem.media_type);
    setRemoveConfirmItem(null);
}, [actions, removeConfirmItem]);

// const isInWatchlist = useCallback(
//     (id: number) => watchlistIds.has(id),
//     [watchlistIds]
// );
    const Footer = useCallback(() => {
    if (loading.isLoadingMore) {
        return (
            <div className="discover-loading" style={{ padding: "2rem" }}>
                <div className="discover-spinner" />
                <p>Loading more...</p>
            </div>
        );
    }

    if (!loading.hasMore && visibleResults.length > 0) {
        return (
            <p
                style={{
                    textAlign: "center",
                    color: "rgba(255,255,255,0.3)",
                    fontSize: ".85rem",
                    padding: "1rem",
                }}
            >
                You've reached the end
            </p>
        );
    }

    return null;
}, [
    loading.isLoadingMore,
    loading.hasMore,
    visibleResults.length,
]);
    // Determine if we should show the page
    if (!isVisible) {
        return <div className="discover-page" style={{ display: 'none' }} />
    }
    // style={{ height: '100vh', display: 'flex', flexDirection: 'column' }}
    return (
        <div className={`discover-page${showHero ? ' discover-page--with-hero' : ''}`}>
            {showHero && <DiscoverHero />}
            <div className="discover-container" style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
                {loading.isLoading ? (
                    <div className="discover-loading" aria-live="polite">
                        <div className="discover-spinner" />
                        <p>Loading results...</p>
                    </div>
                ) : visibleResults.length === 0 ? (
                    <div className="discover-empty">
                        <p>{filters.query ? 'No results found' : 'Nothing to show'}</p>
                    </div>
                ) : (
                        <div style={{ flex: 1, minHeight: 0, width: '100%' }}>
                                <VirtuosoGrid
                                    key={`${filters.mediaType}-${filters.sortBy}-${filters.selectedGenres?.join(',') ?? 'all'}-${filters.yearFrom ?? 'all'}-${filters.yearTo ?? 'all'}-${filters.query}`}
                                    increaseViewportBy={{
                                            top: isMobile ? 200 : 400,
                                            bottom: isMobile ? 400 : 800,
                                        }}
                                    computeItemKey={(index) => {
                                            const item = visibleResults[index]
                                            return item ? mediaKey(item.media_type, item.id) : `idx-${index}`
                                        }}
                                    style={{ width: '100%' }}
                                    useWindowScroll={true}
                                    data={visibleResults}
                                rangeChanged={(range) => {
                                    const { endIndex } = range
                                    const threshold = isMobile ? 15 : 20
                                    const state = useDiscoverStore.getState()

                                    if (
                                        endIndex >= visibleResults.length - threshold &&
                                        state.hasMore &&
                                        !state.isLoadingMore &&
                                        !state.isLoading
                                    ) {
                                        void state.fetchData(state.page + 1)
                                    }
                                }}
                                overscan={isMobile ? 50 : 100}
                                listClassName="discover-grid"
                                itemContent={(index) => {
                                    const item = visibleResults[index];
                                    if (!item) return null;

                                    return (
                                        <DiscoverCard
                                            item={item}
                                            onAdd={handleAddToWatchlist}
                                            isInWatchlist={watchlistIds.has(mediaKey(item.media_type, item.id))}
                                            showIcons={showIcons}
                                        />
                                    );
                                }}
                                components={{ Footer }}
                            />
                        </div>
                )}
            </div>

            {removeConfirmItem && (
                <ConfirmModal
                    isOpen={true}
                    title="Remove from Watchlist"
                    message={`Are you sure you want to remove "${removeConfirmItem.title || removeConfirmItem.name}" from your watchlist?`}
                    onConfirm={handleConfirmRemove}
                    onCancel={() => setRemoveConfirmItem(null)}
                    confirmText="Remove"
                    cancelText="Cancel"
                    confirmColor="danger"
                />
            )}

            <button className="upcoming-new-scroll-top" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })} aria-label="Scroll to top" title="Back to top">
                <i className="fas fa-arrow-up"></i>
            </button>
        </div>
    )
}

export default Discover
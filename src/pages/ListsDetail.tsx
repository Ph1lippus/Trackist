import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CheckCheck, Pencil, Users, X } from 'lucide-react'
import { useParams } from 'react-router-dom'
import { usePageTitle } from '../hooks/usePageTitle'
import { useAuth } from '../hooks/useAuth'
import { useDetailSidebar } from '../hooks/useDetailSidebar'
import { useMediaCardIcons } from '../hooks/useMediaCardIcons'
import { useListsLogic } from '../hooks/useListsLogic'
import MediaCard from '../components/media/MediaCard'
import CastList from '../components/CastList'
import ShareButton from '../components/media/ShareButton'
import { VirtuosoGrid } from 'react-virtuoso'
import ConfirmModal from '../components/modals/ConfirmModal'
import { useMobile } from '../contexts/useMobile'
import { useShowStremioButton } from '../hooks/useShowStremioButton'
import stremioIcon from '../assets/stremio-logo-icon-only-fullcolor.svg'
import { createMovieDeepLink, createTVDeepLink, openInStremio } from '../utils/stremioUtils'
import type { TMDBResult } from '../types'
import { fetchListPopularCast } from '../services/listCastService'
import type { PopularCastMember } from '../services/listCastService'
import { getBestBackdropPath, getBestPoster, getListFeatureDetails, imageUrl, imageUrlOriginal } from '../services/tmdbService'
import type { ListFeatureDetails } from '../services/tmdbService'

type ListTab = 'unwatched' | 'watched'

const ListsDetail: React.FC = () => {
    usePageTitle('Track1st - Lists')
    const { user } = useAuth()
    const { id } = useParams<{ id: string }>()
    const { showIcons } = useMediaCardIcons()
    const { isOpen: isSidebarOpen, setOpen } = useDetailSidebar()
    const { isMobile } = useMobile()
    const { showStremioButton, loading: stremioLoading } = useShowStremioButton()
    const [initialLoading, setInitialLoading] = useState(true)
    const [listTabState, setListTabState] = useState<{ listId: string | undefined; tab: ListTab }>({
        listId: id,
        tab: 'unwatched',
    })
    const [featuredData, setFeaturedData] = useState<({ key: string } & ListFeatureDetails) | null>(null)
    const [showCast, setShowCast] = useState(false)
    const [castLoading, setCastLoading] = useState(false)
    const [popularCast, setPopularCast] = useState<PopularCastMember[]>([])
    const fetchedCastSignatureRef = useRef<string | null>(null)
    const {
        selectedList,
        listItems,
        listItemsLoading,
        listDetailsLoading,
        watchlistIds,
        filteredListItems,
        filteredWatchedItems,
        handleMarkWatched,
        confirmWatchAction,
        cancelWatchAction,
        showWatchConfirmModal,
        pendingWatchItem,
        isWatchOperation,
        showDeleteModal,
        pendingDeleteItem,
        confirmDeleteItem,
        cancelDeleteItem,
        loadListDetails,
        fetchWatchlistIds,
        navigate,
    } = useListsLogic()

    const listTab = listTabState.listId === id ? listTabState.tab : 'unwatched'
    const setListTab = (tab: ListTab) => setListTabState({ listId: id, tab })
    const hasWatchedItems = filteredWatchedItems.length > 0
    const activeListTab: ListTab = hasWatchedItems ? listTab : 'unwatched'

    // Standout pick: best grade first (list_items stores vote_average only),
    // with deterministic tie-breaks so the choice never shifts between renders.
    // Prefer unwatched titles, falling back to any item once all are watched.
    const featuredItem = useMemo(() => {
        const pool = filteredListItems.length > 0 ? filteredListItems : listItems
        return pool.reduce<(typeof pool)[number] | null>((best, item) => {
            if (!best) return item
            const ratingDiff = (item.vote_average ?? 0) - (best.vote_average ?? 0)
            if (ratingDiff !== 0) return ratingDiff > 0 ? item : best
            const dateDiff = (item.release_date ?? '').localeCompare(best.release_date ?? '')
            if (dateDiff !== 0) return dateDiff > 0 ? item : best
            return item.title.localeCompare(best.title) < 0 ? item : best
        }, null)
    }, [filteredListItems, listItems])
    const featuredKey = featuredItem ? `${featuredItem.media_type}:${featuredItem.tmdb_id}` : null
    const activeFeaturedData = featuredData?.key === featuredKey ? featuredData : null

    // On phones, mirror the movie/TV detail pages by using the best no-language
    // poster as the hero background instead of a backdrop.
    const featuredBackdrop = useMemo(() => {
        const heroPoster = isMobile
            ? getBestPoster(activeFeaturedData?.images?.posters) ??
                activeFeaturedData?.poster_path ??
                featuredItem?.poster_path ??
                null
            : null
        return heroPoster ??
            getBestBackdropPath(activeFeaturedData?.images?.backdrops) ??
            activeFeaturedData?.backdrop_path ??
            null
    }, [activeFeaturedData, featuredItem, isMobile])
    const featuredTitle = activeFeaturedData?.title ?? featuredItem?.title ?? ''
    const featuredDescription = activeFeaturedData?.overview || featuredItem?.overview || ''
    const logos = activeFeaturedData?.images?.logos
    const featuredLogo = logos?.find(logo => logo.language === 'en')?.file_path ??
        logos?.[0]?.file_path ?? null

    // Stable MediaCard item references let React.memo skip re-renders on scroll/tab changes.
    const mediaCardItems = useMemo(() => {
        const map = new Map<string, TMDBResult>()
        for (const item of listItems) {
            map.set(item.id, {
                id: item.tmdb_id,
                title: item.title,
                poster_path: item.poster_path,
                media_type: item.media_type,
            })
        }
        return map
    }, [listItems])

    // Load list details when component mounts or id changes
    useEffect(() => {
        let cancelled = false

        async function loadData() {
            try {
                if (id) await loadListDetails(id)
            } finally {
                if (!cancelled) setInitialLoading(false)
            }
        }

        void loadData()
        void fetchWatchlistIds().catch(error => {
            console.error('Failed to load list watchlist status:', error)
        })

        return () => {
            cancelled = true
        }
    }, [id, loadListDetails, fetchWatchlistIds])

    const featuredMediaType = featuredItem?.media_type
    const featuredTmdbId = featuredItem?.tmdb_id
    useEffect(() => {
        if (!featuredMediaType || featuredTmdbId == null || !featuredKey) return

        let cancelled = false

        const fetchFeaturedBackdrop = async () => {
            try {
                const details = await getListFeatureDetails(featuredMediaType, featuredTmdbId)
                if (!cancelled) {
                    setFeaturedData({ key: featuredKey, ...details })
                }
            } catch (error) {
                console.error('Failed to load featured list title:', error)
            }
        }
        void fetchFeaturedBackdrop()

        return () => {
            cancelled = true
        }
    }, [featuredMediaType, featuredTmdbId, featuredKey])

    // Lazy, cached cast aggregation: only runs the first time the user opens
    // the cast panel (or when the list's titles change), never on page load.
    const castSignature = listItems.map(item => `${item.media_type}:${item.tmdb_id}`).join(',')
    useEffect(() => {
        if (!showCast || !castSignature || fetchedCastSignatureRef.current === castSignature) return

        let cancelled = false
        setCastLoading(true)
        void fetchListPopularCast(listItems)
            .then(cast => {
                if (!cancelled) {
                    fetchedCastSignatureRef.current = castSignature
                    setPopularCast(cast)
                }
            })
            .catch(error => console.error('Failed to load list cast:', error))
            .finally(() => {
                if (!cancelled) setCastLoading(false)
            })

        return () => {
            cancelled = true
        }
    }, [showCast, castSignature, listItems])

    if ((initialLoading && !selectedList) || listDetailsLoading || listItemsLoading) {
        return (
            <section className="detail-page-loading" aria-live="polite">
                Loading list...
            </section>
        )
    }

    if (!selectedList) {
        return (
            <section className="lists-page">
                <div className="lists-page__empty-state">
                    <p>List not found or still loading.</p>
                </div>
            </section>
        )
    }

    const activeItems = activeListTab === 'watched' ? filteredWatchedItems : filteredListItems
    const shareUrl = new URL(`/ListsDetail/${selectedList.id}`, window.location.origin).toString()
    const isListOwner = user?.id === selectedList.user_id
    // "Next up" is the first unwatched title in the saved list order.
    const nextUpItem = filteredListItems[0] ?? (filteredWatchedItems.length === 0 ? listItems[0] : undefined)
    const handleOpenNextInStremio = () => {
        if (!nextUpItem) return
        const link = nextUpItem.media_type === 'tv'
            ? createTVDeepLink(nextUpItem.tmdb_id)
            : createMovieDeepLink(nextUpItem.tmdb_id)
        openInStremio(link)
    }
    const showNextInStremio = showStremioButton && !stremioLoading && Boolean(nextUpItem)
    const nextInStremioButton = showNextInStremio ? (
        <button
            className="detail-page__icon-btn"
            onClick={handleOpenNextInStremio}
            title={`Open "${nextUpItem?.title}" in Stremio`}
            aria-label={`Open "${nextUpItem?.title}" in Stremio`}
        >
            <img src={stremioIcon} alt="Stremio" className="detail-page__stremio-logo" />
        </button>
    ) : null

    return (
        <>
            <div
                className="lists-page--view"
            >
                {featuredBackdrop && (
                    <div className="lists-page__backdrop" aria-hidden="true">
                        <img
                            src={imageUrlOriginal(featuredBackdrop) ?? undefined}
                            alt=""
                            loading="eager"
                            decoding="async"
                            fetchPriority="high"
                        />
                    </div>
                )}
                <header
                    className={`lists-page__hero${listItems.length === 0 ? ' lists-page__hero--no-feature' : ''}`}
                >
                    <section className="lists-page__hero-list">
                        <h1>{selectedList.title}</h1>
                        <div className="lists-page__view-meta">
                            <span>{selectedList.is_public ? 'Public' : 'Private'}</span>
                            <span>•</span>
                            <span>{listItems.length} {listItems.length === 1 ? 'item' : 'items'}</span>
                            {listItems.length > 0 && (
                                <>
                                    <span>•</span>
                                    <span>{filteredWatchedItems.length} watched</span>
                                </>
                            )}
                        </div>
                        <p className="lists-page__view-description">{selectedList.description || 'No description'}</p>
                        {!isMobile && (
                            <div className="detail-page__actions">
                                {listItems.length > 0 && (
                                    <button
                                        className="detail-page__icon-btn"
                                        onClick={() => setShowCast(value => !value)}
                                        title={showCast ? 'Hide Cast' : 'Most Known Cast'}
                                        aria-label={showCast ? 'Hide Cast' : 'Most Known Cast'}
                                        aria-expanded={showCast}
                                    >
                                        <Users size={18} />
                                    </button>
                                )}
                                <ShareButton
                                    url={shareUrl}
                                    title={selectedList.title}
                                    text={selectedList.description || undefined}
                                />
                                {nextInStremioButton}
                                {isListOwner && (
                                    <button
                                        className="detail-page__icon-btn"
                                        aria-label="Edit list"
                                        title="Edit list"
                                        onClick={() => navigate(`/ListsEditPage/${selectedList.id}`)}
                                    >
                                        <Pencil size={18} />
                                    </button>
                                )}
                            </div>
                        )}
                    </section>

                    {listItems.length > 0 && (
                        <section className="lists-page__hero-featured">
                            <span className="lists-page__featured-label">Standout pick</span>
                            {featuredLogo ? (
                                <img
                                    className="lists-page__featured-logo"
                                    src={imageUrl(featuredLogo, 'w500') ?? undefined}
                                    alt={featuredTitle}
                                />
                            ) : (
                                <h2>{featuredTitle || listItems[0]?.title}</h2>
                            )}
                            {featuredDescription && (
                                <p className="lists-page__featured-description">{featuredDescription}</p>
                            )}
                        </section>
                    )}
                </header>

                <div className="lists-page__view-content">
                    {hasWatchedItems && (
                        <div className="lists-page__items-header">
                            <div className="profile-tabs lists-page__profile-tabs" role="tablist">
                                <button
                                    role="tab"
                                    aria-selected={activeListTab === 'unwatched'}
                                    className={`profile-tab ${activeListTab === 'unwatched' ? 'active' : ''}`}
                                    onClick={() => setListTab('unwatched')}
                                >
                                    <span className="profile-tab__text">Not Watched</span>
                                </button>
                                <button
                                    role="tab"
                                    aria-selected={activeListTab === 'watched'}
                                    className={`profile-tab ${activeListTab === 'watched' ? 'active' : ''}`}
                                    onClick={() => setListTab('watched')}
                                >
                                    <span className="profile-tab__text">Watched</span>
                                </button>
                            </div>
                        </div>
                    )}

                    {listItems.length === 0 ? (
                        <div className="lists-page__empty-state">
                            <p>This list is empty. Click "Edit List" to add content!</p>
                        </div>
                    ) : activeItems.length === 0 ? (
                        <div className="profile-empty">
                            <i className="fa-regular fa-circle-check profile-empty__icon" aria-hidden="true" />
                            {activeListTab === 'unwatched' ? (
                                <>
                                    <h3>All caught up!</h3>
                                    <p>You've watched everything in this list.</p>
                                </>
                            ) : (
                                <>
                                    <h3>Nothing watched yet</h3>
                                    <p>Mark a title as watched to see it here.</p>
                                </>
                            )}
                        </div>
                    ) : (
                        <VirtuosoGrid
                            increaseViewportBy={{
                                top: isMobile ? 200 : 400,
                                bottom: isMobile ? 400 : 800,
                            }}
                            computeItemKey={(index) => activeItems[index]?.id ?? index}
                            style={{ width: '100%' }}
                            useWindowScroll={true}
                            data={activeItems}
                            overscan={isMobile ? 50 : 100}
                            listClassName="discover-grid"
                            itemContent={(index) => {
                                const item = activeItems[index]
                                const cardItem = mediaCardItems.get(item.id)
                                return cardItem ? (
                                    <MediaCard
                                        item={cardItem}
                                        isInWatchlist={watchlistIds.has(item.tmdb_id)}
                                        listMode={true}
                                        onMarkWatched={activeListTab === 'unwatched' ? handleMarkWatched : undefined}
                                        onMarkUnwatched={activeListTab === 'watched' ? handleMarkWatched : undefined}
                                        showIcons={showIcons}
                                    />
                                ) : null
                            }}
                        />
                    )}

                    {showCast && listItems.length > 0 && (
                        <section className="lists-page__cast-section">
                            <div className="lists-page__cast-header">
                                <div>
                                    <h2>Most known cast</h2>
                                    <p>Top actors and actresses across this list</p>
                                </div>
                                <button
                                    type="button"
                                    className="detail-page__icon-btn"
                                    onClick={() => setShowCast(false)}
                                    aria-label="Hide cast"
                                    title="Hide cast"
                                >
                                    <X size={18} />
                                </button>
                            </div>
                            {castLoading ? (
                                <p className="lists-page__cast-status">Loading cast...</p>
                            ) : popularCast.length > 0 ? (
                                <CastList cast={popularCast} isInModal={false} maxItems={isMobile ? 8 : 16} />
                            ) : (
                                <p className="lists-page__cast-status">No cast available for this list.</p>
                            )}
                        </section>
                    )}
                </div>
            </div>

            {isMobile && selectedList.id === id && createPortal(
                <div className={`detail-page__actions-mobile${isSidebarOpen ? ' detail-page__actions-mobile--open' : ''}`}>
                    {listItems.length > 0 && (
                        <button
                            className="detail-page__icon-btn"
                            onClick={() => setShowCast(value => !value)}
                            title={showCast ? 'Hide Cast' : 'Most Known Cast'}
                            aria-label={showCast ? 'Hide Cast' : 'Most Known Cast'}
                            aria-expanded={showCast}
                        >
                            <Users size={18} />
                        </button>
                    )}
                    <ShareButton
                        url={shareUrl}
                        title={selectedList.title}
                        text={selectedList.description || undefined}
                    />
                    {nextInStremioButton}
                    {isListOwner && (
                        <button
                            className="detail-page__icon-btn"
                            onClick={() => {
                                setOpen(false)
                                navigate(`/ListsEditPage/${selectedList.id}`)
                            }}
                            aria-label="Edit list"
                            title="Edit list"
                        >
                            <Pencil size={18} />
                        </button>
                    )}
                </div>,
                document.body
            )}

            {showWatchConfirmModal && (
                <ConfirmModal
                    isOpen={showWatchConfirmModal}
                    title={isWatchOperation ? 'Mark as Watched' : 'Mark as Unwatched'}
                    message={isWatchOperation
                        ? `Are you sure you want to mark "${pendingWatchItem?.title || pendingWatchItem?.name}" as watched?`
                        : `Are you sure you want to mark "${pendingWatchItem?.title || pendingWatchItem?.name}" as unwatched?`}
                    onConfirm={confirmWatchAction}
                    onCancel={cancelWatchAction}
                    confirmText={isWatchOperation ? 'Mark as Watched' : 'Mark as Unwatched'}
                    confirmColor={isWatchOperation ? 'success' : 'primary'}
                />
            )}
            {showDeleteModal && (
                <ConfirmModal
                    isOpen={showDeleteModal}
                    title="Remove from List"
                    message={`Are you sure you want to remove "${pendingDeleteItem?.title}" from this list?`}
                    onConfirm={confirmDeleteItem}
                    onCancel={cancelDeleteItem}
                    confirmText="Remove"
                    confirmColor="danger"
                />
            )}
        </>
    )
}

export default ListsDetail

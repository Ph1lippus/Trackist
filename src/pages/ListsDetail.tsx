import React, { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { Pencil } from 'lucide-react'
import { useParams } from 'react-router-dom'
import { usePageTitle } from '../hooks/usePageTitle'
import { useAuth } from '../hooks/useAuth'
import { useDetailSidebar } from '../hooks/useDetailSidebar'
import { useMediaCardIcons } from '../hooks/useMediaCardIcons'
import { useListsLogic } from '../hooks/useListsLogic'
import MediaCard from '../components/media/MediaCard'
import { VirtuosoGrid } from 'react-virtuoso'
import ConfirmModal from '../components/modals/ConfirmModal'
import { useMobile } from '../contexts/useMobile'
import { getBestBackdropPath, getListFeatureDetails, imageUrl, imageUrlOriginal } from '../services/tmdbService'
import type { ListFeatureDetails } from '../services/tmdbService'

const ListsDetail: React.FC = () => {
    usePageTitle('Track1st - Lists')
    const { user } = useAuth()
    const { id } = useParams<{ id: string }>()
    const { showIcons } = useMediaCardIcons()
    const { isOpen: isSidebarOpen, setOpen } = useDetailSidebar()

    const { isMobile } = useMobile()
    const [initialLoading, setInitialLoading] = useState(true)
    const [featuredData, setFeaturedData] = useState<({ key: string } & ListFeatureDetails) | null>(null)
    const {
        selectedList,
        listItems,
        listItemsLoading,
        listDetailsLoading,
        activeTab,
        setActiveTab,
        watchlistIds,
        watchedListItems,
        showWatchConfirmModal,
        pendingWatchItem,
        isWatchOperation,
        showDeleteModal,
        pendingDeleteItem,
        filteredListItems,
        filteredWatchedItems,
        handleMarkWatched,
        confirmWatchAction,
        cancelWatchAction,
        confirmDeleteItem,
        cancelDeleteItem,
        loadListDetails,
        fetchWatchlistIds,
        navigate,
    } = useListsLogic()

    const featuredItem = useMemo(
        () => listItems.reduce<(typeof listItems)[number] | null>(
            (best, item) => !best || (item.vote_average ?? 0) > (best.vote_average ?? 0) ? item : best,
            null
        ),
        [listItems]
    )
    const featuredKey = featuredItem ? `${featuredItem.media_type}:${featuredItem.tmdb_id}` : null
    const activeFeaturedData = featuredData?.key === featuredKey ? featuredData : null
    const featuredBackdrop = getBestBackdropPath(activeFeaturedData?.images?.backdrops) ??
        activeFeaturedData?.backdrop_path ?? null
    const featuredTitle = activeFeaturedData?.title ?? featuredItem?.title ?? ''
    const featuredDescription = activeFeaturedData?.overview || featuredItem?.overview || ''
    const logos = activeFeaturedData?.images?.logos
    const featuredLogo = logos?.find(logo => logo.language === 'en')?.file_path ??
        logos?.[0]?.file_path ?? null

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

    useEffect(() => {
        if (!featuredItem || !featuredKey) return

        let cancelled = false

        const fetchFeaturedBackdrop = async () => {
            try {
                const details = await getListFeatureDetails(featuredItem.media_type, featuredItem.tmdb_id)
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
    }, [featuredItem, featuredKey])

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
                        <p className="lists-page__view-description">{selectedList.description || 'No description'}</p>
                        <div className="lists-page__view-meta">
                            <span>{selectedList.is_public ? 'Public' : 'Private'}</span>
                            <span>•</span>
                            <span>{listItems.length} {listItems.length === 1 ? 'item' : 'items'}</span>
                        </div>
                        {user?.id === selectedList.user_id && (
                            <button
                                className="lists-page__action-btn lists-page__action-btn--primary"
                                aria-label="Edit list"
                                title="Edit list"
                                onClick={() => navigate(`/ListsEditPage/${selectedList.id}`)}
                            >
                                <i className="fa-solid fa-pen-to-square" aria-hidden="true" />
                            </button>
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
                    <div className="lists-page__items-header">
                        <div className="lists-page__tabs">
                            <button
                                className={`lists-page__tab ${activeTab === 'all' ? 'lists-page__tab--active' : ''}`}
                                onClick={() => setActiveTab('all')}
                            >
                                All ({filteredListItems.length})
                            </button>
                            {listItems.some(item => item.media_type === 'movie') && (
                                <button
                                    className={`lists-page__tab ${activeTab === 'movie' ? 'lists-page__tab--active' : ''}`}
                                    onClick={() => setActiveTab('movie')}
                                >
                                    Movies ({listItems.filter(i => i.media_type === 'movie' && !watchedListItems.has(i.tmdb_id)).length})
                                </button>
                            )}
                            {listItems.some(item => item.media_type === 'tv') && (
                                <button
                                    className={`lists-page__tab ${activeTab === 'tv' ? 'lists-page__tab--active' : ''}`}
                                    onClick={() => setActiveTab('tv')}
                                >
                                    TV Shows ({listItems.filter(i => i.media_type === 'tv' && !watchedListItems.has(i.tmdb_id)).length})
                                </button>
                            )}
                        </div>
                    </div>

                    {/* Empty state – no items at all */}
{filteredListItems.length === 0 && filteredWatchedItems.length === 0 ? (
    <div className="lists-page__empty-state">
        <p>This list is empty. Click "Edit List" to add content!</p>
    </div>
) : (
    <>
        {/* Unwatched items section */}
        {filteredListItems.length > 0 && (
            <VirtuosoGrid
                increaseViewportBy={{
                    top: isMobile ? 200 : 400,
                    bottom: isMobile ? 400 : 800,
                }}
                computeItemKey={(index) => filteredListItems[index]?.id ?? index}
                style={{ height: '100%', width: '100%' }}
                useWindowScroll={true}
                data={filteredListItems}
                overscan={isMobile ? 50 : 100}
                listClassName="discover-grid"
                itemContent={(index) => {
                    const item = filteredListItems[index]
                    return (
                        <MediaCard
                            item={{
                                id: item.tmdb_id,
                                title: item.title,
                                poster_path: item.poster_path,
                                media_type: item.media_type
                            }}
                            isInWatchlist={watchlistIds.has(item.tmdb_id)}
                            listMode={true}
                            onMarkWatched={handleMarkWatched}
                            onMarkUnwatched={undefined}
                            showIcons={showIcons}
                        />
                    )
                }}
            />
        )}

        {/* Watched items section – always shown if there are any */}
        {filteredWatchedItems.length > 0 && (
            <div className="lists-page__watched-section">
                <h3 className="lists-page__watched-title">
                    Watched ( {filteredWatchedItems.length} )
                    {filteredListItems.length === 0 && (
                        <span style={{ marginLeft: '0.5rem', fontSize: '0.8rem', fontWeight: 'normal', color: 'rgba(255,255,255,0.5)' }}>
                            – All items in this list have been watched!
                        </span>
                    )}
                </h3>
                <VirtuosoGrid
                    increaseViewportBy={{
                        top: isMobile ? 50 : 100,
                        bottom: isMobile ? 100 : 200,
                    }}
                    computeItemKey={(index) => filteredWatchedItems[index]?.id ?? index}
                    style={{ width: '100%' }}
                    useWindowScroll={true}
                    data={filteredWatchedItems}
                    overscan={isMobile ? 50 : 100}
                    listClassName="discover-grid"
                    itemContent={(index) => {
                        const item = filteredWatchedItems[index]
                        return (
                            <MediaCard
                                item={{
                                    id: item.tmdb_id,
                                    title: item.title,
                                    poster_path: item.poster_path,
                                    media_type: item.media_type
                                }}
                                isInWatchlist={watchlistIds.has(item.tmdb_id)}
                                listMode={true}
                                onMarkUnwatched={handleMarkWatched}
                                onMarkWatched={undefined}
                                showIcons={showIcons}
                            />
                        )
                    }}
                />
            </div>
        )}
    </>
)}
                </div>
            </div>

            {isMobile && selectedList.id === id && user?.id === selectedList.user_id && createPortal(
                <div className={`detail-page__actions-mobile${isSidebarOpen ? ' detail-page__actions-mobile--open' : ''}`}>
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

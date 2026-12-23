import React, { useEffect, memo } from 'react'
import { useParams } from 'react-router-dom'
import { usePageTitle } from '../hooks/usePageTitle'
import { useListsLogic } from '../hooks/useListsLogic'
import MediaCard from '../components/media/MediaCard'
import { VirtuosoGrid } from 'react-virtuoso'
import ConfirmModal from '../components/modals/ConfirmModal'
import { deleteList } from '../services/profileService'
import { useMobile } from '../contexts/useMobile'
import { useSearch } from '../hooks/useSearch'
import type { TMDBResult } from '../types'
import { ArrowDown, ArrowUp } from 'lucide-react'

// Memoized item renderer to prevent re-mounts during scroll
const BrowseCard = memo(({ item, onAdd }: { 
    item: TMDBResult
    onAdd: (item: TMDBResult) => void
}) => (
    <MediaCard
        item={item}
        onAddToList={onAdd}
        isInWatchlist={false}
        forceActionIcons={true}
    />
))

const ListsEditPage: React.FC = () => {
    usePageTitle('Track1st - Lists')
    const { id } = useParams<{ id: string }>()
    const { isMobile } = useMobile()
    const {
        inputValue,
        setInputValue,
        isLoading: isSearchLoading,
        commitQuery,
        clear: clearSearch,
    } = useSearch()
    
    const {
        selectedList,
        listItems,
        title,
        setTitle,
        description,
        setDescription,
        isPublic,
        setIsPublic,
        saving,
        isNewList,
        browseLoading,
        browsePage,
        hasMore,
        selectedGenre,
        sortBy,
        watchlistIds,
        reordering,
        isFetchingRef,
        showWatchConfirmModal,
        pendingWatchItem,
        isWatchOperation,
        showDeleteModal,
        pendingDeleteItem,
        filteredBrowseResults,
        Footer,
        handleSave,
        handleAddToList,
        handleDeleteItem,
        confirmWatchAction,
        cancelWatchAction,
        confirmDeleteItem,
        cancelDeleteItem,
        handleMoveUp,
        handleMoveDown,
        loadListDetails,
        fetchBrowseData,
        fetchWatchlistIds,
        initNewList,
        committedQuery,
        navigate,
    } = useListsLogic()

    // Load list details when editing an existing list
    useEffect(() => {
        if (id && id !== 'new') {
            loadListDetails(id)
        } else if (id === 'new') {
            initNewList()
        }
        fetchWatchlistIds()
    }, [id, loadListDetails, fetchWatchlistIds, initNewList])

    // Fetch browse data when filters change (not on initial load)
    useEffect(() => {
        if (selectedList || isNewList) {
            fetchBrowseData(1, true)
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedList, isNewList, sortBy, selectedGenre, committedQuery])

    return (
        <div className="lists-page lists-page--split">
            {/* Left side: Form + List Items */}
            <div className="lists-page__form-section">
                <div className="lists-page__form">
                    <div className="form-group">
                        <label htmlFor="listTitle">Title *</label>
                        <input
                            id="listTitle"
                            type="text"
                            value={title}
                            onChange={(e) => setTitle(e.target.value)}
                            placeholder="My Awesome List"
                            maxLength={100}
                        />
                    </div>
                    <div className="form-group">
                        <label htmlFor="listDescription">Description</label>
                        <textarea
                            id="listDescription"
                            value={description}
                            onChange={(e) => setDescription(e.target.value)}
                            placeholder="What's this list about?"
                            rows={4}
                            maxLength={2500}
                        />
                    </div>
                    <div className={`lists-page__form-options${isNewList ? ' lists-page__form-options--new' : ''}`}>
                        <div className="form-group lists-page__public-option">
                            <label className="checkbox-label">
                                <input
                                    type="checkbox"
                                    checked={isPublic}
                                    onChange={(e) => setIsPublic(e.target.checked)}
                                    aria-label="Make this list public"
                                />
                                <span>Public</span>
                            </label>
                        </div>
                        <div className="lists-page__form-actions">
                            {!isNewList && (
                                <button
                                    className="lists-page__action-btn lists-page__action-btn--danger"
                                    onClick={async () => {
                                        if (confirm('Are you sure you want to delete this list?')) {
                                            const { error } = await deleteList(selectedList!.id)
                                            if (!error) {
                                                navigate('/Lists')
                                            }
                                        }
                                    }}
                                >
                                    Delete
                                </button>
                            )}
                            <button
                                className="lists-page__action-btn lists-page__action-btn--primary"
                                onClick={handleSave}
                                disabled={saving}
                            >
                                {saving ? (isNewList ? 'Creating...' : 'Saving...') : (isNewList ? 'Create' : 'Save')}
                            </button>
                        </div>
                    </div>
                </div>

                {/* List Items Section - Show ALL items including watched */}
                <div className="lists-page__items-section">
                    <div className="lists-page__items-header">
                        <h2>Your picks <span>({listItems.length})</span></h2>
                    </div>

                    {listItems.length === 0 ? (
                        <div className="lists-page__empty-state">
                            <i className="fa-solid fa-film"></i>
                            <p>This list is empty. Use the search bar to find content to add!</p>
                        </div>
                    ) : (
                        <div className="lists-page__items-grid">
                            {listItems.map((item, itemIndex) => (
                                <div key={item.id} className="lists-page__item-wrapper">
                                    {selectedList && !item.id.startsWith('draft-') && (
                                        <div className="lists-page__reorder-controls">
                                            <button
                                                className="lists-page__reorder-btn"
                                                onClick={() => handleMoveUp(item)}
                                                disabled={itemIndex === 0 || reordering === item.id}
                                                title="Move up"
                                            >
                                                <ArrowUp size={18} strokeWidth={2} />
                                            </button>
                                            <button
                                                className="lists-page__reorder-btn"
                                                onClick={() => handleMoveDown(item)}
                                                disabled={itemIndex === listItems.length - 1 || reordering === item.id}
                                                title="Move down"
                                            >
                                                <ArrowDown size={18} strokeWidth={2} />
                                            </button>
                                        </div>
                                    )}
                                    <MediaCard
                                        item={{
                                            id: item.tmdb_id,
                                            title: item.title,
                                            poster_path: item.poster_path,
                                            media_type: item.media_type
                                        }}
                                        isInWatchlist={watchlistIds.has(item.tmdb_id)}
                                        listMode={true}
                                        onDelete={() => handleDeleteItem(item)}
                                        forceActionIcons={true}
                                    />
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            </div>

            {/* Right side: Browse grid for adding items */}
            <div className="lists-page__discover-section">
                <div className="lists-page__discover-header">
                    <h2>Find your next pick</h2>
                    <p>Search movies and TV shows, then add them to your list.</p>
                </div>

                <form
                    className="lists-page__search"
                    onSubmit={(event) => {
                        event.preventDefault()
                        commitQuery()
                    }}
                >
                    <div className="navbar-search-box">
                        <svg className="navbar-search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                            <circle cx="11" cy="11" r="8" />
                            <path d="m21 21-4.35-4.35" />
                        </svg>
                        <input
                            type="text"
                            className="navbar-search-input"
                            placeholder="Search movies and TV shows"
                            value={inputValue}
                            onChange={(event) => setInputValue(event.target.value)}
                            onKeyDown={(event) => {
                                if (event.key === 'Enter') {
                                    event.preventDefault()
                                    commitQuery()
                                }
                            }}
                            autoComplete="off"
                            spellCheck="false"
                            aria-label="Search movies and TV shows to add"
                        />
                        {isSearchLoading ? (
                            <span className="lists-page__search-spinner" aria-label="Searching" />
                        ) : inputValue ? (
                            <button
                                type="button"
                                className="navbar-search-clear"
                                onClick={clearSearch}
                                aria-label="Clear search"
                            >
                                <i className="fa-solid fa-xmark" />
                            </button>
                        ) : null}
                    </div>
                </form>

                {browseLoading && browsePage === 1 ? (
                    <div className="discover-loading">
                        <div className="discover-spinner" />
                        <p>Loading...</p>
                    </div>
                ) : filteredBrowseResults.length === 0 ? (
                    <div className="lists-page__empty-state">
                        <p>No content to add</p>
                    </div>
                ) : (
                    <div style={{ flex: 1, minHeight: 0, width: '100%' }}>
                        <VirtuosoGrid
                            computeItemKey={(index) => filteredBrowseResults[index]?.id ?? index}
                            style={{ width: '100%' }}
                            data={filteredBrowseResults}
                            rangeChanged={(range) => {
                                // Load more items when user scrolls near the end
                                // This fires continuously during scrolling (unlike endReached which only fires on mobile when finger lifts)
                                const { endIndex } = range
                                const totalItems = filteredBrowseResults.length
                                const threshold = isMobile ? 5 : 10 // Prefetch only when close to the end
                                
                                if (endIndex >= totalItems - threshold && hasMore && !isFetchingRef.current) {
                                    fetchBrowseData(browsePage + 1)
                                }
                            }}
                            components={{ Footer }}
                            useWindowScroll={true}
                            increaseViewportBy={{
                                top: isMobile ? 50 : 100,
                                bottom: isMobile ? 100 : 200,
                            }}
                            overscan={isMobile ? 20 : 40}
                            listClassName="discover-grid"
                            itemContent={(index) => {
                                const item = filteredBrowseResults[index]
                                if (!item) return null
                                return (
                                    <BrowseCard
                                        item={item}
                                        onAdd={handleAddToList}
                                    />
                                )
                            }}
                        />
                    </div>
                )}
            </div>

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
        </div>
    )
}

export default ListsEditPage
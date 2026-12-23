import React, { useMemo, useCallback } from 'react'
import { imageUrl } from '../../services/tmdbService'
import type { TMDBResult } from '../../types'
import { Link } from "react-router-dom"
import { useMobile } from '../../contexts/useMobile'
import useDetailModalStore from '../../stores/detailModalStore'
import { Bookmark, Eye, EyeOff, Plus, Trash2 } from 'lucide-react'

type ResultItem = TMDBResult

export interface MediaCardProps {
    item: ResultItem
    isInWatchlist?: boolean
    compact?: boolean
    onAdd?: (item: ResultItem) => void
    onMarkWatched?: (item: ResultItem) => void
    onMarkUnwatched?: (item: ResultItem) => void
    onAddToList?: (item: ResultItem) => void
    onDelete?: (item: ResultItem) => void
    listMode?: boolean
    episodesLeft?: number
    priority?: boolean
    selected?: boolean
    selectable?: boolean
    onSelect?: (item: ResultItem) => void
    hideAddButton?: boolean
    showIcons?: boolean
    forceActionIcons?: boolean
}
/**
 * Stable, memoized media card.
 *
 * - Wrapped in React.memo so it only re-renders when its props change.
 * - All internal callbacks are stable (useCallback) so parent re-renders
 *   do not force child re-renders.
 * - Image space is reserved via aspect-ratio so there is zero layout shift
 *   when the poster loads.
 */
const MediaCard: React.FC<MediaCardProps> = ({
    item,
    isInWatchlist = false,
    compact = false,
    onAdd,
    onMarkWatched,
    onMarkUnwatched,
    onAddToList,
    onDelete,
    listMode = false,
    episodesLeft,
    priority = false,
    selected = false,
    selectable = false,
    onSelect,
    hideAddButton = false,
    showIcons = true,
    forceActionIcons = false,
}) => {
    const { isMobile } = useMobile()
    const isPerson = item.media_type === 'person'
    
    const imgUrl = useMemo(
        () => {
            const imageSize = isMobile ? 'w185' : 'w342'
            return isPerson ? imageUrl(item.profile_path ?? null, imageSize) : imageUrl(item.poster_path ?? null, imageSize)
        },
        [isPerson, item.profile_path, item.poster_path, isMobile],
    )

    const displayTitle = useMemo(
        () => item.title || item.name || 'Untitled',
        [item.title, item.name],
    )


    const href =
    item.media_type === "person"
        ? `/person/${item.id}`
        : item.media_type === "tv"
        ? `/tv/${item.id}`
        : `/movie/${item.id}`

    const handleAddClick = useCallback(
        (e: React.MouseEvent | React.TouchEvent) => {
            e.stopPropagation()
            e.preventDefault()
            onAdd?.(item)
        },
        [onAdd, item],
    )

    const handleAddToListClick = useCallback(
        (e: React.MouseEvent | React.TouchEvent) => {
            e.stopPropagation()
            e.preventDefault()
            onAddToList?.(item)
        },
        [onAddToList, item],
    )

    const handleMarkWatchedClick = useCallback(
        (e: React.MouseEvent | React.TouchEvent) => {
            e.stopPropagation()
            e.preventDefault()
            onMarkWatched?.(item)
        },
        [onMarkWatched, item],
    )

    const handleMarkUnwatchedClick = useCallback(
        (e: React.MouseEvent | React.TouchEvent) => {
            e.stopPropagation()
            e.preventDefault()
            onMarkUnwatched?.(item)
        },
        [onMarkUnwatched, item],
    )

    const handleDeleteClick = useCallback(
        (e: React.MouseEvent | React.TouchEvent) => {
            e.stopPropagation()
            e.preventDefault()
            onDelete?.(item)
        },
        [onDelete, item],
    )

    const handleCardClick = useCallback(
        (e: React.MouseEvent) => {
            if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
            if (selectable) {
                e.preventDefault()
                e.stopPropagation()
                onSelect?.(item)
                return
            }
            if ((e.target as HTMLElement).closest('button')) return
            e.preventDefault()
            const mediaType = item.media_type as 'movie' | 'tv' | 'person'
            if (mediaType) {
                useDetailModalStore.getState().open(mediaType, item.id)
            }
        },
        [selectable, item, onSelect],
    )
    const showAddButton = !compact && onAdd && !listMode && !hideAddButton && showIcons
    const actionIconsVisible = showIcons || forceActionIcons
    const showAddToListButton = !compact && onAddToList && !isPerson && !listMode && actionIconsVisible
    const showMarkWatched = !compact && !isPerson && onMarkWatched && !onMarkUnwatched && actionIconsVisible
    const showMarkUnwatched = !compact && !isPerson && onMarkUnwatched && !onMarkWatched && actionIconsVisible
    const showDeleteButton = !compact && onDelete && !isPerson && listMode && actionIconsVisible
    const showInWatchlistIndicator =
        !compact && !isPerson && !onMarkWatched && !onMarkUnwatched && !onAdd && !onDelete && !listMode && !onAddToList && !selectable && !hideAddButton && showIcons

    return (
        <article 
            className={`media-card${selected ? ' media-card--selected' : ''}`}
            style={{ cursor: selectable ? 'pointer' : undefined }}
        >
            <Link 
                to={href} 
                className="media-card__poster"
                onClick={handleCardClick}
            >
                {imgUrl && <img src={imgUrl} alt={displayTitle} loading="lazy" fetchPriority={priority ? "high" : "auto"} decoding="async" />}
                {!imgUrl && (
                    <div className="media-card__no-poster">
                        <span className="media-card__no-poster-title">{displayTitle}</span>
                    </div>
                )}
                {episodesLeft !== undefined && episodesLeft > 0 && (
                    <span className="media-card__episodes-left">+{episodesLeft}</span>
                )}
                {showAddButton && (
                    <button
                        className="media-card__icon-btn"
                        onClick={handleAddClick}
                        onTouchStart={(e) => {
                            // Prevent scroll only on the button itself
                            e.stopPropagation()
                        }}
                        title={isInWatchlist ? (isPerson ? 'Following' : 'In watchlist') : (isPerson ? 'Follow' : 'Add to watchlist')}
                    >
                        <Bookmark
                            size={18}
                            strokeWidth={2}
                            color="currentColor"
                            fill={isInWatchlist ? 'currentColor' : 'none'}
                        />
                    </button>
                )}
                {showAddToListButton && (
                    <button
                        className="media-card__list-icon"
                        onClick={handleAddToListClick}
                        onTouchStart={(e) => {
                            e.stopPropagation()
                        }}
                        title="Add to list"
                    >
                        <Plus size={18} strokeWidth={2} />
                    </button>
                )}
                {showMarkWatched && (
                    <button
                        className="media-card__icon-btn"
                        onClick={handleMarkWatchedClick}
                        onTouchStart={(e) => {
                            e.stopPropagation()
                        }}
                        title="Mark as watched"
                    >
                        <Eye size={18} strokeWidth={2} />
                    </button>
                )}
                {showMarkUnwatched && (
                    <button
                        className="media-card__icon-btn"
                        onClick={handleMarkUnwatchedClick}
                        onTouchStart={(e) => {
                            e.stopPropagation()
                        }}
                        title="Mark as unwatched"
                    >
                        <EyeOff size={18} strokeWidth={2} />
                    </button>
                )}
                {showDeleteButton && (
                    <button
                        className="media-card__icon-btn"
                        onClick={handleDeleteClick}
                        onTouchStart={(e) => {
                            e.stopPropagation()
                        }}
                        title="Remove from list"
                    >
                        <Trash2 size={18} strokeWidth={2} />
                    </button>
                )}
                {showInWatchlistIndicator && (
                    <div
                        className="media-card__icon-btn"
                        title={isInWatchlist ? 'In watchlist' : 'Add to watchlist'}
                        onClick={(e) => {
                            e.stopPropagation()
                            e.preventDefault()
                        }}
                    >
                        {isInWatchlist ? (
                            <Bookmark
                                size={18}
                                strokeWidth={2}
                                color="currentColor"
                                fill={isInWatchlist ? 'currentColor' : 'none'}
                            />
                        ) : (
                            <i className="fa-regular fa-bookmark"></i>
                        )}
                    </div>
                )}
            </Link>
            <div className="media-card__body">
                <h3>
                    <Link
                        to={href}
                        onClick={handleCardClick}
                        style={{ textDecoration: "none", color: "inherit" }}
                    >
                        {displayTitle}
                    </Link>
                </h3>
            </div>
        </article>
    )
}

// Custom comparison: only re-render when the item identity, watchlist state, or
// action callbacks change. Because the store provides stable action references,
// the card will not re-render during scroll.
export default React.memo(MediaCard, (prev, next) => {
    return (
        prev.item === next.item &&
        prev.isInWatchlist === next.isInWatchlist &&
        prev.compact === next.compact &&
        prev.onAdd === next.onAdd &&
        prev.onMarkWatched === next.onMarkWatched &&
        prev.onMarkUnwatched === next.onMarkUnwatched &&
        prev.onAddToList === next.onAddToList &&
        prev.onDelete === next.onDelete &&
        prev.listMode === next.listMode &&
        prev.episodesLeft === next.episodesLeft &&
        prev.priority === next.priority &&
        prev.selected === next.selected &&
        prev.selectable === next.selectable &&
        prev.onSelect === next.onSelect &&
        prev.hideAddButton === next.hideAddButton &&
        prev.showIcons === next.showIcons &&
        prev.forceActionIcons === next.forceActionIcons
    )
})







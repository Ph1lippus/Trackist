import React, { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { usePageTitle } from '../hooks/usePageTitle'
import { useListsLogic } from '../hooks/useListsLogic'
import { useAuth } from '../hooks/useAuth'
import { useMobile } from '../contexts/useMobile'
import { useDetailSidebar } from '../hooks/useDetailSidebar'
import { imageUrl } from '../services/tmdbService'
import type { UserList } from '../types'

const Lists: React.FC = () => {
    usePageTitle('Track1st - Lists')
    const { user } = useAuth()
    const { isMobile } = useMobile()
    const { isOpen: isSidebarOpen, setOpen } = useDetailSidebar()
    const [publicPageState, setPublicPageState] = useState({ query: '', page: 1 })
    const {
        filteredLists,
        publicLists,
        committedQuery,
        loading,
        fetchLists,
        navigate,
    } = useListsLogic()

    const filteredPublicLists = useMemo(() => {
        if (!committedQuery) return publicLists
        const query = committedQuery.toLowerCase()
        return publicLists.filter(list =>
            list.title.toLowerCase().includes(query) ||
            (list.description || '').toLowerCase().includes(query)
        )
    }, [publicLists, committedQuery])
    const publicPageSize = 15
    const publicPageCount = Math.ceil(filteredPublicLists.length / publicPageSize)
    const requestedPublicPage = publicPageState.query === committedQuery ? publicPageState.page : 1
    const activePublicPage = Math.min(requestedPublicPage, Math.max(1, publicPageCount))
    const pagePublicLists = filteredPublicLists.slice(
        (activePublicPage - 1) * publicPageSize,
        activePublicPage * publicPageSize
    )

    useEffect(() => {
        fetchLists()
    }, [fetchLists])

    const renderListCards = (lists: UserList[], showWatchStats: boolean) => (
        <div className="lists-page__grid">
            {lists.map(list => (
                <div
                    key={list.id}
                    className="lists-page__card"
                    onClick={() => navigate(`/ListsDetail/${list.id}`)}
                >
                    <div className="lists-page__card-poster">
                        {list.poster ? (
                            <img src={imageUrl(list.poster, 'w342') ?? undefined} alt="" />
                        ) : (
                            <div className="lists-page__card-placeholder">
                                <i className="fa-regular fa-images" />
                            </div>
                        )}
                    </div>
                    <div className="lists-page__card-content">
                        <h3>{list.title}</h3>
                        {list.description && <p>{list.description}</p>}
                        {showWatchStats && (
                            <div className="lists-page__card-meta">
                                <span>
                                    <strong>{list.item_count ?? 0}</strong>{' '}
                                    {(list.item_count ?? 0) === 1 ? 'item' : 'items'}
                                </span>
                                <span><strong>{list.watched_count ?? 0}</strong> watched</span>
                            </div>
                        )}
                    </div>
                    {showWatchStats && (
                        <div
                            className="lists-page__card-progress"
                            role="progressbar"
                            aria-label={`${list.watched_count ?? 0} of ${list.item_count ?? 0} list items watched`}
                            aria-valuemin={0}
                            aria-valuemax={list.item_count ?? 0}
                            aria-valuenow={list.watched_count ?? 0}
                        >
                            <span style={{
                                width: `${list.item_count
                                    ? Math.min(100, ((list.watched_count ?? 0) / list.item_count) * 100)
                                    : 0}%`
                            }} />
                        </div>
                    )}
                </div>
            ))}
        </div>
    )

    return (
        <>
            <div className="lists-page">
                <div className="lists-page__container">
                    {publicLists.length > 0 && (
                        <section className="lists-page__public-section">
                            <div className="lists-page__overview-header lists-page__overview-header--public">
                                <div>
                                    <p className="lists-page__eyebrow">COMMUNITY</p>
                                    <h2>Public lists</h2>
                                </div>
                            </div>
                            {filteredPublicLists.length === 0 ? (
                                <p className="lists-page__empty">No public lists match your search.</p>
                            ) : (
                                renderListCards(pagePublicLists, false)
                            )}
                            {publicPageCount > 1 && (
                                <nav className="lists-page__pagination" aria-label="Public list pages">
                                    <button
                                        className="lists-page__pagination-btn"
                                        onClick={() => setPublicPageState({
                                            query: committedQuery,
                                            page: Math.max(1, activePublicPage - 1),
                                        })}
                                        disabled={activePublicPage === 1}
                                        aria-label="Previous page"
                                    >
                                        <ChevronLeft size={18} />
                                        <span>Previous</span>
                                    </button>
                                    <span className="lists-page__pagination-info">
                                        Page {activePublicPage} of {publicPageCount}
                                    </span>
                                    <button
                                        className="lists-page__pagination-btn"
                                        onClick={() => setPublicPageState({
                                            query: committedQuery,
                                            page: Math.min(publicPageCount, activePublicPage + 1),
                                        })}
                                        disabled={activePublicPage >= publicPageCount}
                                        aria-label="Next page"
                                    >
                                        <span>Next</span>
                                        <ChevronRight size={18} />
                                    </button>
                                </nav>
                            )}
                        </section>
                    )}

                    {user && (
                        <section className="lists-page__user-section">
                            <div className="lists-page__overview-header">
                                <div>
                                    <p className="lists-page__eyebrow">YOUR COLLECTIONS</p>
                                    <h1>Your lists</h1>
                                </div>
                                <button
                                    className="lists-page__create-btn"
                                    onClick={() => navigate('/ListsEditPage/new')}
                                >
                                    <i className="fa-solid fa-plus"></i> New List
                                </button>
                            </div>
                            {!loading && filteredLists.length === 0 ? (
                                <p className="lists-page__empty">
                                    {committedQuery ? 'No lists match your search' : 'No lists yet. Create your first list!'}
                                </p>
                            ) : filteredLists.length > 0 ? (
                                renderListCards(filteredLists, true)
                            ) : null}
                        </section>
                    )}

                    {!user && publicLists.length === 0 && !loading && (
                        <p className="lists-page__empty">Sign in to create your own lists.</p>
                    )}
                    {loading && publicLists.length === 0 && !user && (
                        <p className="lists-page__empty">Loading public lists...</p>
                    )}
                </div>
            </div>
            {isMobile && user && createPortal(
                <div className={`detail-page__actions-mobile${isSidebarOpen ? ' detail-page__actions-mobile--open' : ''}`}>
                    <button
                        className="detail-page__icon-btn"
                        onClick={() => {
                            setOpen(false)
                            navigate('/ListsEditPage/new')
                        }}
                        aria-label="Create new list"
                        title="Create new list"
                    >
                        <Plus size={18} />
                    </button>
                </div>,
                document.body
            )}
        </>
    )
}

export default Lists

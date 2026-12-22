import React, { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { Plus } from 'lucide-react'
import { usePageTitle } from '../hooks/usePageTitle'
import { useListsLogic } from '../hooks/useListsLogic'
import { useAuth } from '../hooks/useAuth'
import { useMobile } from '../contexts/useMobile'
import { useDetailSidebar } from '../hooks/useDetailSidebar'
import { imageUrl } from '../services/tmdbService'

const Lists: React.FC = () => {
    usePageTitle('Track1st - Lists')
    const { user } = useAuth()
    const { isMobile } = useMobile()
    const { isOpen: isSidebarOpen, setOpen } = useDetailSidebar()
    const {
        filteredLists,
        committedQuery,
        loading,
        fetchLists,
        navigate,
    } = useListsLogic()

    useEffect(() => {
        fetchLists()
    }, [fetchLists])

    return (
        <>
            <div className="lists-page">
                <div className="lists-page__container">
                    {user ? (
                        <>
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
                            ) : (
                                <div className="lists-page__grid">
                                    {filteredLists.map(list => (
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
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </>
                    ) : (
                        <p className="lists-page__empty">Sign in to create and view your lists.</p>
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

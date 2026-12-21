import React, { useEffect } from 'react'
import { usePageTitle } from '../hooks/usePageTitle'
import { useListsLogic } from '../hooks/useListsLogic'
import { useAuth } from '../hooks/useAuth'
import { imageUrl } from '../services/tmdbService'

const Lists: React.FC = () => {
    usePageTitle('Track1st - Lists')
    const { user } = useAuth()
    const {
        publicLists,
        filteredLists,
        committedQuery,
        loading,
        fetchLists,
        navigate,
    } = useListsLogic()

    useEffect(() => {
        fetchLists()
    }, [fetchLists])

    const filteredPublicLists = committedQuery
        ? publicLists.filter(list =>
            list.title.toLowerCase().includes(committedQuery.toLowerCase()) ||
            (list.description || '').toLowerCase().includes(committedQuery.toLowerCase())
        )
        : publicLists

    return (
        <div className="lists-page">
            <div className="lists-page__container">
                {user && (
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
                )}

                {filteredPublicLists.length > 0 && (
                    <>
                        <div className="lists-page__overview-header lists-page__overview-header--public">
                            <h1>Public Lists</h1>
                        </div>
                        <div className="lists-page__grid">
                            {filteredPublicLists.map(list => (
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
                                        <div className="lists-page__card-meta">
                                            <span>by {list.profiles?.display_name || 'Anonymous'}</span>
                                        </div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </>
                )}

                {!loading && filteredPublicLists.length === 0 && (
                    <p className="lists-page__empty">
                        {committedQuery ? 'No public lists match your search' : 'No public lists available yet.'}
                    </p>
                )}
            </div>
        </div>
    )
}

export default Lists

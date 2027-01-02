import React, { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useAuthStore } from '../../stores/useAuthStore'
import useAddToListStore, { type AddToListMedia } from '../../stores/addToListStore'
import { cacheService } from '../../services/cacheService'
import { useLibraryStore } from '../../stores/useLibraryStore'
import { addToList, createList, getListItems, getUserLists } from '../../services/profileService'
import type { UserList } from '../../types'

interface ListWithAdded extends UserList {
    alreadyAdded: boolean
}

const invalidateListCaches = async () => {
    await Promise.all([
        cacheService.clearPattern('lists'),
        cacheService.clearPattern('public-lists'),
        cacheService.clearPattern('list-details'),
        cacheService.clearPattern('list_items'),
        cacheService.clearPattern('list_watched'),
        cacheService.clearPattern('library'),
        cacheService.clearPattern('watchlist'),
    ])
}

interface ModalBodyProps {
    item: AddToListMedia
    mediaType: 'movie' | 'tv'
    onClose: () => void
}

const AddToListModalBody: React.FC<ModalBodyProps> = ({ item, mediaType, onClose }) => {
    const user = useAuthStore((state) => state.user)
    const [lists, setLists] = useState<ListWithAdded[]>([])
    const [loading, setLoading] = useState(true)
    const [busyId, setBusyId] = useState<string | null>(null)
    const [creating, setCreating] = useState(false)
    const [newListName, setNewListName] = useState('')
    const [error, setError] = useState<string | null>(null)
    const [successMessage, setSuccessMessage] = useState<string | null>(null)

    const title = item.title || item.name || 'Untitled'

    useEffect(() => {
        if (!user) return
        let cancelled = false

        const load = async () => {
            try {
                const { data, error: listsError } = await getUserLists(user.id)
                if (listsError) throw listsError
                const userLists = data ?? []

                const membershipResults = await Promise.all(
                    userLists.map(async (list) => {
                        const { data: listItems, error: itemsError } = await getListItems(list.id)
                        if (itemsError) throw itemsError
                        return (listItems ?? []).some(
                            (li) => li.tmdb_id === item.id && li.media_type === mediaType
                        )
                    })
                )

                if (cancelled) return
                setLists(userLists.map((list, index) => ({ ...list, alreadyAdded: membershipResults[index] })))
                setError(null)
            } catch (err) {
                console.error('[AddToListModal] Failed to load lists:', err)
                if (!cancelled) setError('Could not load your lists. Please try again.')
            } finally {
                if (!cancelled) setLoading(false)
            }
        }

        void load()
        return () => { cancelled = true }
    }, [item, user, mediaType])

    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape' && !busyId && !creating) onClose()
        }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
    }, [onClose, busyId, creating])

    const handleAdd = useCallback(async (list: ListWithAdded) => {
        if (!user || list.alreadyAdded || busyId) return
        setBusyId(list.id)
        setError(null)
        setSuccessMessage(null)
        try {
            const { error: addError } = await addToList(list.id, {
                media_type: mediaType,
                tmdb_id: item.id,
                title,
                poster_path: item.poster_path || undefined,
                overview: item.overview || undefined,
                vote_average: item.vote_average || undefined,
            })
            if (addError) throw addError

            setLists((prev) => prev.map((l) => l.id === list.id ? { ...l, alreadyAdded: true } : l))
            setSuccessMessage(`Added to "${list.title}"`)
            await invalidateListCaches()
            void useLibraryStore.getState().initialize()
        } catch (err) {
            console.error('[AddToListModal] Failed to add to list:', err)
            setError('Could not add this title to the list. Please try again.')
        } finally {
            setBusyId(null)
        }
    }, [item, mediaType, user, title, busyId])

    const handleCreate = useCallback(async (event: React.FormEvent) => {
        event.preventDefault()
        const trimmed = newListName.trim()
        if (!user || !trimmed || busyId || creating) return
        setCreating(true)
        setError(null)
        setSuccessMessage(null)
        try {
            const { data: newList, error: createError } = await createList(user.id, trimmed)
            if (createError || !newList) throw createError ?? new Error('Could not create list')

            const { error: addError } = await addToList(newList.id, {
                media_type: mediaType,
                tmdb_id: item.id,
                title,
                poster_path: item.poster_path || undefined,
                overview: item.overview || undefined,
                vote_average: item.vote_average || undefined,
            })
            if (addError) throw addError

            setLists((prev) => [{ ...newList, alreadyAdded: true }, ...prev])
            setNewListName('')
            setSuccessMessage(`Created "${newList.title}" and added ${title}`)
            await invalidateListCaches()
            void useLibraryStore.getState().initialize()
        } catch (err) {
            console.error('[AddToListModal] Failed to create list:', err)
            setError('Could not create the list. Please try again.')
        } finally {
            setCreating(false)
        }
    }, [item, mediaType, user, title, newListName, busyId, creating])

    return (
        <div className="confirm-modal-overlay add-to-list-modal-overlay" onClick={onClose}>
            <div
                className="confirm-modal-content add-to-list-modal"
                role="dialog"
                aria-modal="true"
                aria-label="Add to list"
                onClick={(e) => e.stopPropagation()}
            >
                <h3 className="confirm-modal-title">Add to list</h3>
                <p className="confirm-modal-message" title={title}>{title}</p>

                {error && <p className="add-to-list-modal__error" role="alert">{error}</p>}
                {successMessage && <p className="add-to-list-modal__success" role="status">{successMessage}</p>}

                <div className="add-to-list-modal__lists">
                    {loading ? (
                        <div className="add-to-list-modal__state">Loading lists…</div>
                    ) : lists.length === 0 ? (
                        <div className="add-to-list-modal__state">You don't have any lists yet. Create one below.</div>
                    ) : (
                        lists.map((list) => (
                            <button
                                key={list.id}
                                className={`add-to-list-modal__row${list.alreadyAdded ? ' add-to-list-modal__row--added' : ''}`}
                                onClick={() => void handleAdd(list)}
                                disabled={list.alreadyAdded || Boolean(busyId) || creating}
                                title={list.alreadyAdded ? `Already in "${list.title}"` : `Add to "${list.title}"`}
                            >
                                <span className="add-to-list-modal__list-title">{list.title}</span>
                                {busyId === list.id ? (
                                    <span className="add-to-list-modal__added-badge">Adding…</span>
                                ) : list.alreadyAdded ? (
                                    <span className="add-to-list-modal__added-badge">Added</span>
                                ) : null}
                            </button>
                        ))
                    )}
                </div>

                <form className="add-to-list-modal__create" onSubmit={(e) => void handleCreate(e)}>
                    <input
                        type="text"
                        value={newListName}
                        onChange={(e) => setNewListName(e.target.value)}
                        placeholder="New list name…"
                        maxLength={80}
                        disabled={Boolean(busyId) || creating}
                        aria-label="New list name"
                    />
                    <button
                        type="submit"
                        disabled={!newListName.trim() || Boolean(busyId) || creating}
                        title="Create list and add this title"
                    >
                        {creating ? 'Creating…' : 'Create'}
                    </button>
                </form>

                <div className="confirm-modal-actions">
                    <button className="confirm-modal-btn" onClick={onClose} disabled={Boolean(busyId) || creating}>
                        Done
                    </button>
                </div>
            </div>
        </div>
    )
}

const AddToListModal: React.FC = () => {
    const item = useAddToListStore((state) => state.item)
    const close = useAddToListStore((state) => state.close)
    const mediaType = item?.media_type === 'tv' ? 'tv' : item?.media_type === 'movie' ? 'movie' : null

    if (!item || !mediaType) return null

    const container = typeof document !== 'undefined'
        ? document.getElementById('confirm-modal-root') ?? document.body
        : null
    if (!container) return null

    return createPortal(
        <AddToListModalBody
            key={`${mediaType}:${item.id}`}
            item={item}
            mediaType={mediaType}
            onClose={close}
        />,
        container
    )
}

export default React.memo(AddToListModal)

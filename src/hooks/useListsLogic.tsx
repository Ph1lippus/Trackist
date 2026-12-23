import React, { useEffect, useState, useMemo, useCallback, useRef } from 'react'
import { useParams, useNavigate, useLocation } from 'react-router-dom'
import { supabase } from '../services/supabaseClient'
import type { UserList, ListItem, TMDBResult } from '../types'
import { discoverMovies, discoverTV, getGenres, searchMulti, getTVDetails, getTVSeasonDetails } from '../services/tmdbService'
import { addToList, updateList, createList, removeFromList, swapListItems } from '../services/profileService'
import { saveAllEpisodesForShow } from '../services/watchlistService'
import { useSearch } from '../hooks/useSearch'
import { cacheService } from '../services/cacheService'
import { useLibraryStore } from '../stores/useLibraryStore'

export type TabType = 'all' | 'movie' | 'tv'
export type BrowseMediaType = 'movie' | 'tv'

export interface UseListsLogicResult {
    // State
    lists: UserList[]
    publicLists: UserList[]
    selectedList: UserList | null
    listItems: ListItem[]
    listItemsLoading: boolean
    listDetailsLoading: boolean
    loading: boolean
    activeTab: TabType
    title: string
    description: string
    isPublic: boolean
    saving: boolean
    isNewList: boolean
    browseResults: TMDBResult[]
    browseLoading: boolean
    browsePage: number
    hasMore: boolean
    browseMediaType: BrowseMediaType
    genres: { id: number; name: string }[]
    selectedGenre: number | null
    sortBy: string
    watchlistIds: Set<number>
    listItemIds: Set<string>
    watchedListItems: Set<number>
    showWatchConfirmModal: boolean
    pendingWatchItem: TMDBResult | null
    isWatchOperation: boolean
    showDeleteModal: boolean
    pendingDeleteItem: ListItem | null
    reordering: string | null
    isFetchingRef: React.MutableRefObject<boolean>

    // Setters
    setActiveTab: (tab: TabType) => void
    setTitle: (title: string) => void
    setDescription: (desc: string) => void
    setIsPublic: (val: boolean) => void
    setSaving: (val: boolean) => void
    setIsNewList: (val: boolean) => void
    setBrowseMediaType: (val: BrowseMediaType) => void
    setSelectedGenre: (val: number | null) => void
    setSortBy: (val: string) => void
    setShowWatchConfirmModal: (val: boolean) => void
    setShowDeleteModal: (val: boolean) => void
    setSelectedList: (val: UserList | null) => void
    setListItems: (val: ListItem[]) => void
    setListItemIds: (val: Set<string>) => void
    setWatchedListItems: (val: Set<number>) => void
    setLoading: (val: boolean) => void
    initNewList: () => void

    // Functions
    fetchLists: () => Promise<void>
    fetchListItems: (listId: string) => Promise<void>
    fetchWatchlistIds: () => Promise<void>
    loadListDetails: (listId: string) => Promise<void>
    fetchBrowseData: (page?: number, reset?: boolean) => Promise<void>
    handleSave: () => Promise<void>
    handleAddToList: (item: TMDBResult) => Promise<void>
    handleMarkWatched: (item: TMDBResult) => void
    confirmWatchAction: () => Promise<void>
    cancelWatchAction: () => void
    handleDeleteItem: (item: ListItem) => void
    confirmDeleteItem: () => Promise<void>
    cancelDeleteItem: () => void
    handleMoveUp: (item: ListItem) => Promise<void>
    handleMoveDown: (item: ListItem) => Promise<void>

    // Computed
    filteredLists: UserList[]
    filteredListItems: ListItem[]
    filteredWatchedItems: ListItem[]
    filteredBrowseResults: TMDBResult[]
    Footer: () => React.ReactElement | null

    // Hooks
    committedQuery: string
    navigate: ReturnType<typeof useNavigate>
    location: ReturnType<typeof useLocation>
    id: string | undefined
}

export const useListsLogic = (): UseListsLogicResult => {
    const { id } = useParams<{ id: string }>()
    const navigate = useNavigate()
    const location = useLocation()
    const { committedQuery } = useSearch()
    const libraryStore = useLibraryStore()

    // List state
    const [lists, setLists] = useState<UserList[]>([])
    const [publicLists, setPublicLists] = useState<UserList[]>([])
    const [selectedList, setSelectedList] = useState<UserList | null>(null)
    const [listItems, setListItems] = useState<ListItem[]>([])
    const [listItemsLoading, setListItemsLoading] = useState(false)
    const [listDetailsLoading, setListDetailsLoading] = useState(false)
    const [loading, setLoading] = useState(true)
    const [activeTab, setActiveTab] = useState<TabType>('all')

    // Form state
    const [title, setTitle] = useState('')
    const [description, setDescription] = useState('')
    const [isPublic, setIsPublic] = useState(false)
    const [saving, setSaving] = useState(false)
    const [isNewList, setIsNewList] = useState(false)

    // Browse state
    const [browseResults, setBrowseResults] = useState<TMDBResult[]>([])
    const [browseLoading, setBrowseLoading] = useState(false)
    const [browsePage, setBrowsePage] = useState(1)
    const [hasMore, setHasMore] = useState(true)
    const [browseMediaType, setBrowseMediaType] = useState<BrowseMediaType>('movie')
    const [genres, setGenres] = useState<{ id: number; name: string }[]>([])
    const [selectedGenre, setSelectedGenre] = useState<number | null>(null)
    const [sortBy, setSortBy] = useState('popularity.desc')

    // Watchlist state
    const [watchlistIds, setWatchlistIds] = useState<Set<number>>(new Set())
    const [listItemIds, setListItemIds] = useState<Set<string>>(new Set())
    const [watchedListItems, setWatchedListItems] = useState<Set<number>>(new Set())

    // Modal state
    const [showWatchConfirmModal, setShowWatchConfirmModal] = useState(false)
    const [pendingWatchItem, setPendingWatchItem] = useState<TMDBResult | null>(null)
    const [isWatchOperation, setIsWatchOperation] = useState(true)

    // Delete modal state
    const [showDeleteModal, setShowDeleteModal] = useState(false)
    const [pendingDeleteItem, setPendingDeleteItem] = useState<ListItem | null>(null)

    // Reordering state
    const [reordering, setReordering] = useState<string | null>(null)

    const isFetchingRef = useRef(false)

    // Fetch functions
    const fetchLists = useCallback(async () => {
        const { data: { user } } = await supabase.auth.getUser()

        // Try cache first
        if (user) {
            const cachedLists = await cacheService.get<UserList[]>('lists', user.id)
            const cachedPublicLists = await cacheService.get<UserList[]>('public-lists', user.id)

            if (cachedLists) {
                setLists(cachedLists)
                setLoading(false)
            }
            if (cachedPublicLists) {
                setPublicLists(cachedPublicLists)
                setLoading(false)
            }
        } else {
            setLists([])
        }

        // Public lists remain browsable without an account; private lists are
        // filtered by the database's row-level security policy.
        const userListsQuery = user
            ? supabase
                .from('lists')
                .select('*')
                .eq('user_id', user.id)
                .order('updated_at', { ascending: false })
            : Promise.resolve({ data: [] as UserList[], error: null })

        const [userResult, publicResult] = await Promise.all([
            userListsQuery,
            supabase
                .from('lists')
                .select('*')
                .eq('is_public', true)
                .order('updated_at', { ascending: false }),
        ])

        if (userResult.error) console.error('Failed to fetch your lists:', userResult.error)
        if (publicResult.error) console.error('Failed to fetch public lists:', publicResult.error)

        const userLists = userResult.data || []
        const publicListsData = (publicResult.data || []).filter(list => !user || list.user_id !== user.id)

        // 2. Combine all list IDs
        const allListIds = [...userLists.map(l => l.id), ...publicListsData.map(l => l.id)]

        // 3. Fetch list items for posters and the current user's list counts.
        const posterMap: Record<string, string | null> = {}
        const userListIds = new Set(userLists.map(list => list.id))
        const listStats: Record<string, { item_count: number; watched_count: number }> = {}
        let listItems: Array<{
            list_id: string
            poster_path: string | null
            media_type: 'movie' | 'tv'
            tmdb_id: number
            watched_at: string | null
        }> = []
        if (allListIds.length > 0) {
            const { data, error: itemsError } = await supabase
                .from('list_items')
                .select('list_id, poster_path, media_type, tmdb_id, watched_at')
                .in('list_id', allListIds)
                .order('added_at', { ascending: true })

            if (itemsError) {
                console.error('Failed to fetch list items:', itemsError)
            } else {
                listItems = data ?? []
            }
        }

        listItems.forEach(item => {
            if (!posterMap[item.list_id]) {
                posterMap[item.list_id] = item.poster_path
            }
            if (!userListIds.has(item.list_id)) return

            listStats[item.list_id] ??= { item_count: 0, watched_count: 0 }
            listStats[item.list_id].item_count++
        })

        const watchedItemsResult = user && userListIds.size > 0
            ? await supabase
                .from('watchlist')
                .select('media_type, tmdb_id')
                .eq('user_id', user.id)
                .in('status', ['completed', 'caught_up'])
            : null
        if (watchedItemsResult?.error) {
            console.error('Failed to fetch watched list items:', watchedItemsResult.error)
        }
        const watchedKeys = new Set(
            (watchedItemsResult?.data ?? []).map(item => `${item.media_type}:${item.tmdb_id}`)
        )
        listItems.forEach(item => {
            if (
                userListIds.has(item.list_id) &&
                (item.watched_at || watchedKeys.has(`${item.media_type}:${item.tmdb_id}`))
            ) {
                listStats[item.list_id].watched_count++
            }
        })

        // 4. Merge the poster into the list objects
        const userListsWithPoster = userLists.map(list => ({
            ...list,
            poster: posterMap[list.id] || null,
            item_count: listStats[list.id]?.item_count ?? 0,
            watched_count: listStats[list.id]?.watched_count ?? 0,
        }))

        const publicListsWithPoster = publicListsData.map(list => ({
            ...list,
            poster: posterMap[list.id] || null
        }))

        setLists(userListsWithPoster)
        setPublicLists(publicListsWithPoster)
        setLoading(false)
        
        // User-scoped cache keys avoid showing another account's private lists.
        if (user) {
            await cacheService.set('lists', user.id, userListsWithPoster, 5 * 60 * 1000)
            await cacheService.set('public-lists', user.id, publicListsWithPoster, 5 * 60 * 1000)
        }
    }, [])

    const fetchListItems = useCallback(async (listId: string) => {
        setListItemsLoading(true)
        try {
            // Try cache first
            const cacheKey = `list_items:${listId}`
            const cachedItems = await cacheService.get<ListItem[]>(cacheKey, listId)
            const items = cachedItems || (await supabase
                .from('list_items')
                .select('*')
                .eq('list_id', listId)
                .order('position', { ascending: true })).data || []

            if (!cachedItems) {
                await cacheService.set(cacheKey, listId, items, 5 * 60 * 1000)
            }

            // Try to get watched items from cache first
            const watchedCacheKey = `list_watched:${listId}`
            const cachedWatched = await cacheService.get<number[]>(watchedCacheKey, listId)

            if (cachedWatched) {
                setWatchedListItems(new Set(cachedWatched))
            } else {
                // Fetch which of these items are watched from database
                const { data: { user } } = await supabase.auth.getUser()
                if (user && items.length > 0) {
                    const tmdbIds = items.map(item => item.tmdb_id)
                    const { data: watchlistData } = await supabase
                        .from('watchlist')
                        .select('tmdb_id')
                        .eq('user_id', user.id)
                        .in('tmdb_id', tmdbIds)
                        .in('status', ['completed', 'caught_up'])

                    if (watchlistData) {
                        const watchedIds = watchlistData.map(item => item.tmdb_id)
                        setWatchedListItems(new Set(watchedIds))
                        // Cache the result
                        await cacheService.set(watchedCacheKey, listId, watchedIds, 5 * 60 * 1000)
                    } else {
                        setWatchedListItems(new Set())
                    }
                } else {
                    setWatchedListItems(new Set())
                }
            }
            // Commit items only after watched status is known, preventing the
            // initial grid from being reordered when watched data arrives.
            setListItems(items)
            setListItemIds(new Set(items.map(item => `${item.media_type}:${item.tmdb_id}`)))
        } catch (error) {
            console.error('Failed to load list items:', error)
        } finally {
            setListItemsLoading(false)
        }
    }, [])

    const fetchWatchlistIds = useCallback(async () => {
        const { data: { user } } = await supabase.auth.getUser()
        
        if (user) {
            const { data } = await supabase
                .from('watchlist')
                .select('tmdb_id')
                .eq('user_id', user.id)
            if (data) {
                setWatchlistIds(new Set(data.map(item => item.tmdb_id).filter((id): id is number => id != null)))
            }
        }
    }, [])

    const loadListDetails = useCallback(async (listId: string) => {
        setListDetailsLoading(true)
        setLoading(true)
        try {
            const { data: { session } } = await supabase.auth.getSession()
            const cachedList = await cacheService.get<UserList>('list-details', listId)
            const canUseCachedList = cachedList && (
                cachedList.is_public || cachedList.user_id === session?.user.id
            )
            let loadedItemsFromCache = false

            if (canUseCachedList) {
                setSelectedList(cachedList)
                setTitle(cachedList.title)
                setDescription(cachedList.description || '')
                setIsPublic(cachedList.is_public || false)
                setIsNewList(false)
                await fetchListItems(listId)
                loadedItemsFromCache = true
                setLoading(false)
                setListDetailsLoading(false)
            }

            const { data, error } = await supabase
                .from('lists')
                .select('*')
                .eq('id', listId)
                .single()

            if (error) throw error

            if (data) {
                setSelectedList(data)
                setTitle(data.title)
                setDescription(data.description || '')
                setIsPublic(data.is_public || false)
                setIsNewList(false)
                void cacheService.set('list-details', listId, data, 5 * 60 * 1000)
                if (!loadedItemsFromCache) {
                    await fetchListItems(listId)
                }
            } else if (!loadedItemsFromCache) {
                setSelectedList(null)
                setListItems([])
            }
        } catch (err) {
            console.error('Failed to load list:', err)
        } finally {
            setLoading(false)
            setListDetailsLoading(false)
        }
    }, [fetchListItems])

    // Initialize genres and watchlist IDs on mount
    useEffect(() => {
        const init = async () => {
            try {
                const [movieGenres, tvGenres] = await Promise.all([
                    getGenres('movie'),
                    getGenres('tv')
                ])
                const allGenres = [...movieGenres.genres, ...tvGenres.genres]
                const filteredGenres = allGenres.filter(g => g.id !== 10769)
                const uniqueGenres = Array.from(
                    new Map(filteredGenres.map(g => [g.id, g])).values()
                ).sort((a, b) => a.name.localeCompare(b.name))
                setGenres(uniqueGenres)

                await fetchWatchlistIds()
            } catch (err) {
                console.error('Failed to initialize lists page:', err)
            } finally {
                // Ensure loading is set to false even if initialization fails
                setLoading(false)
            }
        }
        init()
    }, [fetchWatchlistIds])

    // Initialize a new list form
    const initNewList = useCallback(() => {
        setIsNewList(true)
        setSelectedList(null)
        setTitle('')
        setDescription('')
        setIsPublic(false)
        setActiveTab('all')
        setListItems([])
        setListItemIds(new Set())
        setWatchedListItems(new Set())
        setLoading(false)
    }, [])

    // Browse data fetching
    const fetchBrowseData = useCallback(async (page: number = 1, reset: boolean = false) => {
        // Allow reset to bypass the fetching guard
        if (isFetchingRef.current && !reset) {
            return
        }
        isFetchingRef.current = true
        setBrowseLoading(true)

        try {
            let data: { results: TMDBResult[]; total_pages?: number }
            let totalPages = 1

            if (committedQuery) {
                data = await searchMulti(committedQuery, page)
                totalPages = data.total_pages || 1
            } else {
                const params = {
                    page,
                    sort_by: sortBy,
                    with_genres: selectedGenre ? String(selectedGenre) : undefined,
                    vote_count_gte: sortBy.includes('release_date') ? undefined : 250,
                }
                const tvSortBy = sortBy.includes('release_date')
                    ? sortBy.replace('release_date', 'first_air_date')
                    : sortBy
                const [movieData, tvData] = await Promise.all([
                    discoverMovies(params),
                    discoverTV({ ...params, sort_by: tvSortBy }),
                ])
                const moviePages = 'total_pages' in movieData && typeof movieData.total_pages === 'number'
                    ? movieData.total_pages
                    : 1
                const tvPages = 'total_pages' in tvData && typeof tvData.total_pages === 'number'
                    ? tvData.total_pages
                    : 1
                data = {
                    results: [
                        ...movieData.results.map(item => ({ ...item, media_type: 'movie' as const })),
                        ...tvData.results.map(item => ({ ...item, media_type: 'tv' as const })),
                    ].sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0)),
                    total_pages: Math.max(moviePages, tvPages),
                }
                totalPages = data.total_pages ?? 1
            }

            const newResults: TMDBResult[] = (data.results || [])
                .filter(r => {
                    if (committedQuery) {
                        return r.media_type === 'movie' || r.media_type === 'tv'
                    }
                    return r.media_type === 'movie' || r.media_type === 'tv'
                })
                .map(r => ({
                    ...r,
                    media_type: r.media_type || (r.first_air_date ? 'tv' : 'movie')
                }))

            if (reset || page === 1) {
                setBrowseResults(committedQuery ? newResults : newResults.slice(0, 20))
            } else {
                setBrowseResults(prev => {
                    const existingIds = new Set(prev.map(item => `${item.media_type}:${item.id}`))
                    const uniqueNew = newResults.filter(item => !existingIds.has(`${item.media_type}:${item.id}`))
                    return [...prev, ...uniqueNew]
                })
            }
            setBrowsePage(page)
            setHasMore(Boolean(committedQuery) && page < totalPages)
        } catch (err) {
            console.error('Failed to fetch browse data:', err)
            // Ensure browse results are set to empty array on error
            if (reset || page === 1) {
                setBrowseResults([])
                setHasMore(false)
            }
        } finally {
            setBrowseLoading(false)
            isFetchingRef.current = false
        }
    }, [sortBy, selectedGenre, committedQuery])

    // Handle save
    const handleSave = useCallback(async () => {
        if (saving) return
        if (!title.trim()) {
            alert('Please enter a title for your list.')
            return
        }

        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return

        setSaving(true)
        try {
            let listId = selectedList?.id
            if (isNewList) {
                const { data, error } = await createList(user.id, title.trim(), description.trim() || undefined, isPublic)
                if (error) {
                    alert('Error creating list: ' + error.message)
                    return
                }
                if (data) {
                    listId = data.id
                    setIsNewList(false)
                    setSelectedList(data)
                }
            } else if (selectedList) {
                const { error } = await updateList(selectedList.id, {
                    title: title.trim(),
                    description: description.trim() || undefined,
                    is_public: isPublic
                })
                if (error) {
                    alert('Error updating list: ' + error.message)
                    return
                }
                setSelectedList(prev => prev ? { ...prev, title: title.trim(), description: description.trim(), is_public: isPublic } : null)
            }

            if (!listId) return

            const draftItems = listItems.filter(item => item.id.startsWith('draft-'))
            const failedDrafts: ListItem[] = []
            const addedKeys = new Set<string>()
            for (const item of draftItems) {
                const { error } = await addToList(listId, {
                    media_type: item.media_type,
                    tmdb_id: item.tmdb_id,
                    title: item.title,
                    poster_path: item.poster_path,
                    overview: item.overview,
                    vote_average: item.vote_average,
                })
                if (error) {
                    failedDrafts.push(item)
                } else {
                    addedKeys.add(`${item.media_type}:${item.tmdb_id}`)
                }
            }

            if (failedDrafts.length > 0) {
                setListItems(prev => [
                    ...prev.filter(item => !draftItems.some(draft => draft.id === item.id)),
                    ...failedDrafts,
                ])
                setListItemIds(prev => new Set([...prev, ...addedKeys]))
                alert('Your list was saved, but some items could not be added. Please try saving again.')
                return
            }

            if (draftItems.length > 0) {
                cacheService.clearPattern('list_items')
                await fetchListItems(listId)
            }
            navigate(`/ListsDetail/${listId}`, { replace: true })
        } catch (err) {
            console.error('Failed to save list:', err)
            alert('Failed to save list. Please try again.')
        } finally {
            setSaving(false)
        }
    }, [title, description, isPublic, saving, isNewList, selectedList, listItems, navigate, fetchListItems])

    const handleAddToList = useCallback(async (item: TMDBResult) => {
        if (item.media_type !== 'movie' && item.media_type !== 'tv') return
        const itemKey = `${item.media_type}:${item.id}`
        if (listItemIds.has(itemKey)) return

        if (!selectedList) {
            if (!isNewList) return
            const draftItem: ListItem = {
                id: `draft-${itemKey}`,
                list_id: '',
                media_type: item.media_type,
                tmdb_id: item.id,
                title: item.title || item.name || 'Untitled',
                poster_path: item.poster_path || undefined,
                overview: item.overview || undefined,
                vote_average: item.vote_average,
                added_at: new Date().toISOString(),
            }
            setListItems(prev => [...prev, draftItem])
            setListItemIds(prev => new Set([...prev, itemKey]))
            return
        }

        const { error } = await addToList(selectedList.id, {
            media_type: item.media_type,
            tmdb_id: item.id,
            title: item.title || item.name || 'Untitled',
            poster_path: item.poster_path || undefined,
            overview: item.overview || undefined,
            vote_average: item.vote_average || undefined
        })
        if (error) {
            console.error('Failed to add item to list:', error)
            alert('Could not add this title to the list. Please try again.')
        } else {
            // Invalidate all caches to reflect the change globally
            cacheService.clearPattern('library')
            cacheService.clearPattern('watchlist')
            cacheService.clearPattern('list_watched')
            cacheService.clearPattern('list_items')
            setListItemIds(prev => new Set([...prev, itemKey]))
            await fetchListItems(selectedList.id)
            // Refresh library store
            await libraryStore.initialize()
        }
    }, [selectedList, isNewList, listItemIds, setListItems, setListItemIds, libraryStore, fetchListItems])

    const handleMarkWatched = useCallback(async (item: TMDBResult) => {
        const isWatched = watchedListItems.has(item.id)
        setPendingWatchItem(item)
        setIsWatchOperation(!isWatched)
        setShowWatchConfirmModal(true)
    }, [watchedListItems])

    const confirmWatchAction = useCallback(async () => {
        if (!pendingWatchItem) return

        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return

        setShowWatchConfirmModal(false)

        if (isWatchOperation) {
            // Mark as watched
            if (watchlistIds.has(pendingWatchItem.id)) {
                // Update existing watchlist item
                const isTv = pendingWatchItem.media_type === 'tv'
                let showEnded = true
                if (isTv) {
                    const details = await getTVDetails(pendingWatchItem.id)
                    showEnded = details.status === 'Ended' || details.status === 'Canceled'
                }

                await supabase.from('watchlist')
                    .update({ 
                        status: isTv ? (showEnded ? 'completed' : 'caught_up') : 'completed', 
                        completed_at: showEnded ? new Date().toISOString() : null, 
                        updated_at: new Date().toISOString() 
                    })
                    .eq('user_id', user.id).eq('tmdb_id', pendingWatchItem.id)

                // If it's a TV show, mark all episodes as watched
                if (pendingWatchItem.media_type === 'tv') {
                    const { data: watchlistItem } = await supabase
                        .from('watchlist')
                        .select('id, tmdb_id')
                        .eq('user_id', user.id)
                        .eq('tmdb_id', pendingWatchItem.id)
                        .single()

                    if (watchlistItem) {
                        // Mark all episodes as watched by ensuring episode rows exist
                        if (watchlistItem.tmdb_id) {
                            await saveAllEpisodesForShow(watchlistItem.tmdb_id, watchlistItem.id)
                        }

                        // Update current season/episode to total
                        await supabase
                            .from('watchlist')
                            .update({
                                current_season: pendingWatchItem.number_of_seasons || 1,
                                current_episode: pendingWatchItem.number_of_episodes || 0,
                                total_seasons: pendingWatchItem.number_of_seasons || 1,
                                total_episodes: pendingWatchItem.number_of_episodes || 0
                            })
                            .eq('id', watchlistItem.id)
                    }
                }
            } else {
                // Add to watchlist as completed
                const mediaType = pendingWatchItem.media_type || 'movie'
                const watchlistData = {
                    user_id: user.id,
                    media_type: mediaType,
                    tmdb_id: pendingWatchItem.id,
                    title: pendingWatchItem.title || pendingWatchItem.name || '',
                    poster_path: pendingWatchItem.poster_path,
                    overview: pendingWatchItem.overview,
                    release_date: pendingWatchItem.release_date || pendingWatchItem.first_air_date,
                    vote_average: pendingWatchItem.vote_average,
                    status: 'completed',
                    completed_at: new Date().toISOString()
                }

                if (mediaType === 'tv') {
                    // For TV shows, include season/episode info
                    Object.assign(watchlistData, {
                        total_seasons: pendingWatchItem.number_of_seasons || 1,
                        total_episodes: pendingWatchItem.number_of_episodes || 0,
                        current_season: pendingWatchItem.number_of_seasons || 1,
                        current_episode: pendingWatchItem.number_of_episodes || 0
                    })
                }

                const { data: newWatchlistItem } = await supabase.from('watchlist').insert(watchlistData).select().single()

                setWatchlistIds(prev => new Set([...prev, pendingWatchItem.id]))

                // If it's a TV show, fetch and mark all episodes as watched
                if ((mediaType === 'tv') && newWatchlistItem) {
                    // Fetch all episodes from TMDB
                    try {
                        const showDetails = await getTVDetails(pendingWatchItem.id)

                        if (showDetails && showDetails.seasons) {
                            // Add all episodes to watchlist_episodes as watched
                            for (const season of showDetails.seasons) {
                                if (season.season_number > 0 && season.episode_count) {
                                    const seasonData = await getTVSeasonDetails(pendingWatchItem.id, season.season_number)

                                    if (seasonData && seasonData.episodes) {
                                        for (const episode of seasonData.episodes) {
                                            await supabase.from('watchlist_episodes').insert({
                                                watchlist_id: newWatchlistItem.id,
                                                season_number: season.season_number,
                                                episode_number: episode.episode_number,
                                                tmdb_episode_id: episode.id,
                                                title: episode.name,
                                                still_path: episode.still_path,
                                                overview: episode.overview,
                                                vote_average: episode.vote_average,
                                                air_date: episode.air_date,
                                                runtime: episode.runtime
                                            })
                                        }
                                    }
                                }
                            }
                        }
                    } catch (error) {
                        console.error('Failed to fetch TV show episodes:', error)
                    }
                }
            }
            // Update watched list items state immediately
            setWatchedListItems(prev => {
                const newSet = new Set([...prev, pendingWatchItem.id])
                // Update cache with new state
                if (selectedList) {
                    const cacheKey = `list_watched:${selectedList.id}`
                    cacheService.set(cacheKey, selectedList.id, Array.from(newSet), 5 * 60 * 1000)
                }
                // Invalidate all caches to reflect the change globally
                cacheService.clearPattern('library')
                cacheService.clearPattern('watchlist')
                cacheService.clearPattern('list_watched')
                cacheService.clearPattern('list_items')

                // Fetch fresh data and update cache
                setTimeout(async () => {
                    const { data: { user } } = await supabase.auth.getUser()
                    if (user) {
                        const { data: freshWatchlist } = await supabase
                            .from('watchlist')
                            .select('*')
                            .eq('user_id', user.id)
                        if (freshWatchlist) {
                            await cacheService.set('library', user.id, freshWatchlist, 5 * 60 * 1000)
                        }
                    }
                    // Refresh the library store to update Finished page
                    await libraryStore.initialize()
                }, 100)

                return newSet
            })
        } else {
            // Unwatch
            await supabase.from('watchlist')
                .update({ status: 'planning', completed_at: null, updated_at: new Date().toISOString() })
                .eq('user_id', user.id).eq('tmdb_id', pendingWatchItem.id)

            // If it's a TV show, unmark all episodes as watched
            if (pendingWatchItem.media_type === 'tv') {
                const { data: watchlistItem } = await supabase
                    .from('watchlist')
                    .select('id')
                    .eq('user_id', user.id)
                    .eq('tmdb_id', pendingWatchItem.id)
                    .single()

                if (watchlistItem) {
                    await supabase
                        .from('watchlist_episodes')
                        .delete()
                        .eq('watchlist_id', watchlistItem.id)

                    // Reset progress
                    await supabase
                        .from('watchlist')
                        .update({
                            current_season: 1,
                            current_episode: 0
                        })
                        .eq('id', watchlistItem.id)
                }
            }

            setWatchedListItems(prev => {
                const newSet = new Set(prev)
                newSet.delete(pendingWatchItem.id)
                // Update cache with new state
                if (selectedList) {
                    const cacheKey = `list_watched:${selectedList.id}`
                    cacheService.set(cacheKey, selectedList.id, Array.from(newSet), 5 * 60 * 1000)
                }
                // Invalidate all caches to reflect the change globally
                cacheService.clearPattern('library')
                cacheService.clearPattern('watchlist')
                cacheService.clearPattern('list_watched')
                cacheService.clearPattern('list_items')

                // Fetch fresh data and update cache
                setTimeout(async () => {
                    const { data: { user } } = await supabase.auth.getUser()
                    if (user) {
                        const { data: freshWatchlist } = await supabase
                            .from('watchlist')
                            .select('*')
                            .eq('user_id', user.id)
                        if (freshWatchlist) {
                            await cacheService.set('library', user.id, freshWatchlist, 5 * 60 * 1000)
                        }
                    }
                    // Refresh the library store to update Finished page
                    await libraryStore.initialize()
                }, 100)

                return newSet
            })
        }

        setPendingWatchItem(null)

        // Refresh library store to update Finished page
        await libraryStore.initialize()
    }, [pendingWatchItem, isWatchOperation, watchlistIds, selectedList, libraryStore])

    const cancelWatchAction = useCallback(() => {
        setShowWatchConfirmModal(false)
        setPendingWatchItem(null)
    }, [])

    const handleDeleteItem = useCallback((item: ListItem) => {
        setPendingDeleteItem(item)
        setShowDeleteModal(true)
    }, [])

    const confirmDeleteItem = useCallback(async () => {
        if (!pendingDeleteItem) return

        if (!selectedList || pendingDeleteItem.id.startsWith('draft-')) {
            const itemKey = `${pendingDeleteItem.media_type}:${pendingDeleteItem.tmdb_id}`
            setListItems(prev => prev.filter(item => item.id !== pendingDeleteItem.id))
            setListItemIds(prev => {
                const next = new Set(prev)
                next.delete(itemKey)
                return next
            })
            setShowDeleteModal(false)
            setPendingDeleteItem(null)
            return
        }

        const { error } = await removeFromList(selectedList.id, pendingDeleteItem.tmdb_id)
        if (!error) {
            // Invalidate all caches to reflect the change globally
            cacheService.clearPattern('library')
            cacheService.clearPattern('watchlist')
            cacheService.clearPattern('list_watched')
            cacheService.clearPattern('list_items')
            await fetchListItems(selectedList.id)
            // Refresh library store
            await libraryStore.initialize()
        }

        setShowDeleteModal(false)
        setPendingDeleteItem(null)
    }, [pendingDeleteItem, selectedList, libraryStore, fetchListItems])

    const cancelDeleteItem = useCallback(() => {
        setShowDeleteModal(false)
        setPendingDeleteItem(null)
    }, [])

    // Optimistic reorder: update the UI and cache immediately, then persist both
    // positions concurrently without refetching the whole list or library.
    const moveListItem = useCallback(async (item: ListItem, direction: -1 | 1) => {
        if (!selectedList || reordering) return
        const previousOrder = listItems
        const itemIndex = previousOrder.findIndex(listItem => listItem.id === item.id)
        const neighborIndex = itemIndex + direction
        if (itemIndex < 0 || neighborIndex < 0 || neighborIndex >= previousOrder.length) return

        const neighbor = previousOrder[neighborIndex]
        if (!neighbor) return

        // Add the position adjustment to the neighbors to keep the swapped order
        // consistent even if legacy rows share the same position.
        const nextOrder = [...previousOrder]
        ;[nextOrder[itemIndex], nextOrder[neighborIndex]] = [nextOrder[neighborIndex], nextOrder[itemIndex]]
        const itemPosition = item.position ?? itemIndex
        const neighborPosition = neighbor.position ?? neighborIndex
        const resolvedItemPosition = itemPosition === neighborPosition ? itemIndex : itemPosition
        const resolvedNeighborPosition = itemPosition === neighborPosition ? neighborIndex : neighborPosition

        setReordering(item.id)
        setListItems(nextOrder)
        void cacheService.set(`list_items:${selectedList.id}`, selectedList.id, nextOrder, 5 * 60 * 1000)

        try {
            await swapListItems(
                selectedList.id,
                item.id,
                neighbor.id,
                resolvedItemPosition,
                resolvedNeighborPosition,
            )
        } catch (error) {
            console.error('Failed to reorder list item:', error)
            setListItems(previousOrder)
            void cacheService.set(`list_items:${selectedList.id}`, selectedList.id, previousOrder, 5 * 60 * 1000)
            alert('Could not reorder this item. Please try again.')
        } finally {
            setReordering(null)
        }
    }, [selectedList, listItems, reordering])

    const handleMoveUp = useCallback((item: ListItem) => moveListItem(item, -1), [moveListItem])
    const handleMoveDown = useCallback((item: ListItem) => moveListItem(item, 1), [moveListItem])

    // Filter the current user's lists based on the global search.
    const filteredLists = useMemo(() => {
        if (!committedQuery) return lists
        const q = committedQuery.toLowerCase()
        return lists.filter(list =>
            list.title.toLowerCase().includes(q) ||
            (list.description || '').toLowerCase().includes(q)
        )
    }, [lists, committedQuery])

    // Filter list items based on active tab
    const filteredListItems = useMemo(() => {
        let items = listItems
        if (activeTab === 'movie') {
            items = listItems.filter(item => item.media_type === 'movie')
        } else if (activeTab === 'tv') {
            items = listItems.filter(item => item.media_type === 'tv')
        }
        // Exclude watched items while preserving the saved list position.
        return items.filter(item => !watchedListItems.has(item.tmdb_id))
    }, [listItems, activeTab, watchedListItems])

    // Filter watched items based on active tab
    const filteredWatchedItems = useMemo(() => {
        let items = listItems.filter(item => watchedListItems.has(item.tmdb_id))
        if (activeTab === 'movie') {
            items = items.filter(item => item.media_type === 'movie')
        } else if (activeTab === 'tv') {
            items = items.filter(item => item.media_type === 'tv')
        }
        return items
    }, [listItems, activeTab, watchedListItems])

    // Filter browse results to exclude items already in the list
    const filteredBrowseResults = useMemo<TMDBResult[]>(() => {
        if (!browseResults.length) return []
        return browseResults.filter((item: TMDBResult) => !listItemIds.has(`${item.media_type}:${item.id}`))
    }, [browseResults, listItemIds])

    // Footer component for VirtuosoGrid
    const Footer = useCallback(() => {
        if (browseLoading && browsePage === 1) {
            return (
                <div className="discover-loading" style={{ padding: "2rem" }}>
                    <div className="discover-spinner" />
                    <p>Loading...</p>
                </div>
            );
        }

        if (!hasMore && filteredBrowseResults.length > 0) {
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
    }, [browseLoading, browsePage, hasMore, filteredBrowseResults.length])

    return {
        // State
        lists, publicLists, selectedList, listItems, listItemsLoading, listDetailsLoading, loading, activeTab,
        title, description, isPublic, saving, isNewList,
        browseResults, browseLoading, browsePage, hasMore, browseMediaType,
        genres, selectedGenre, sortBy,
        watchlistIds, listItemIds, watchedListItems,
        showWatchConfirmModal, pendingWatchItem, isWatchOperation,
        showDeleteModal, pendingDeleteItem,
        reordering, isFetchingRef,

        // Setters
        setActiveTab, setTitle, setDescription, setIsPublic, setSaving, setIsNewList,
        setBrowseMediaType, setSelectedGenre, setSortBy,
        setShowWatchConfirmModal, setShowDeleteModal,
        setSelectedList, setListItems, setListItemIds, setWatchedListItems, setLoading,

        // Functions
        fetchLists, fetchListItems, fetchWatchlistIds, loadListDetails,
        fetchBrowseData, handleSave, handleAddToList, handleMarkWatched,
        confirmWatchAction, cancelWatchAction, handleDeleteItem,
        confirmDeleteItem, cancelDeleteItem, handleMoveUp, handleMoveDown,
        initNewList,

        // Computed
        filteredLists, filteredListItems, filteredWatchedItems, filteredBrowseResults,
        Footer,

        // Hooks
        committedQuery, navigate, location, id,
    }
}
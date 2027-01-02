import { create } from 'zustand'
import type { TMDBResult } from '../types'

export type AddToListMedia = Pick<
    TMDBResult,
    'id' | 'media_type' | 'poster_path' | 'overview' | 'vote_average' | 'release_date' | 'first_air_date'
> & {
    title?: string
    name?: string
}

interface AddToListState {
    item: AddToListMedia | null
    open: (item: AddToListMedia) => void
    close: () => void
}

const useAddToListStore = create<AddToListState>((set) => ({
    item: null,
    open: (item) => set({ item }),
    close: () => set({ item: null }),
}))

export default useAddToListStore

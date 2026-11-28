import { create } from 'zustand'

type DetailType = 'movie' | 'tv' | 'person' | 'episode'

// A single open detail in the overlay stack. The overlay keeps the whole stack
// mounted (previous details stay rendered underneath the top one) so that going
// back to a person/movie/etc. shows it exactly as it was — same state, same
// scroll position — instead of unmounting and re-fetching it from scratch.
interface DetailEntry {
  type: DetailType
  id: number
  season?: number
  episode?: number
  backdropUrl?: string | null
  backdropClassName?: string | null
}

interface DetailModalState {
  isOpen: boolean
  // True only during the overlay's exit fade (the ~EXIT_MS after isOpen flips
  // false). Lets App.tsx / the Navbar keep the underlying page hidden and the
  // navbar transparent for the full fade-out so the close doesn't pop the page
  // and navbar back in before the overlay has finished fading. Transient and
  // never persisted.
  isExiting: boolean
  type: DetailType | null
  id: number | null
  season?: number
  episode?: number
  stack: DetailEntry[]
  backdropUrl: string | null
  backdropClassName: string | null
  // The URL the modal is pinned to. While the modal is open the address bar
  // never changes, so React Router never navigates and the page underneath
  // stays mounted (scroll/state intact). A single synthetic history entry
  // ("keep-alive") is pushed so Back / device-back surface a popstate we can
  // intercept to pop the modal stack; it is re-pushed on every back until the
  // stack empties, at which point the browser settles back on the pinned URL.
  pinHref: string | null
  setIsExiting: (value: boolean) => void
  open: (type: DetailType, id: number, season?: number, episode?: number, options?: { replace?: boolean }) => void
  back: () => void
  goBack: () => void
  setBackdropUrl: (url: string | null) => void
  setBackdropClassName: (className: string | null) => void
  setRememberedSeason: (showId: number, season: number) => void
  getRememberedSeason: (showId: number) => number | null
  close: () => void
}

const OPEN_PIN_STATE = { detailModalPin: true }

// Query-param key used to make an open modal bookmarkable/shareable. The modal
// still never triggers a route change, so the underlying page stays mounted;
// this only mirrors the open stack into the address bar.
const MODAL_PARAM = 'modal'

const encodeStack = (stack: DetailEntry[]): string =>
    stack
        .map((e) => [e.type, e.id, e.season ?? '', e.episode ?? ''].join(':').replace(/:+$/, ''))
        .join(',')

const decodeStack = (value: string): DetailEntry[] | null => {
    if (!value) return null
    const entries: DetailEntry[] = []
    for (const part of value.split(',')) {
        const bits = part.split(':')
        const type = bits[0] as DetailType
        if (type !== 'movie' && type !== 'tv' && type !== 'person' && type !== 'episode') return null
        const id = Number(bits[1])
        if (!Number.isFinite(id)) return null
        const season = bits[2] ? Number(bits[2]) : undefined
        const episode = bits[3] ? Number(bits[3]) : undefined
        entries.push({ type, id, season, episode })
    }
    return entries.length > 0 ? entries : null
}

const stripModalParam = (href: string): string => {
    const url = new URL(href, window.location.origin)
    url.searchParams.delete(MODAL_PARAM)
    return url.pathname + url.search + url.hash
}

const withModalParam = (href: string, value: string | null): string => {
    const url = new URL(href, window.location.origin)
    if (value) url.searchParams.set(MODAL_PARAM, value)
    else url.searchParams.delete(MODAL_PARAM)
    return url.pathname + url.search + url.hash
}

// Persist the open modal across a refresh: the modal never changes the URL (it
// pins the page it opened over), so a refresh reloads that page from scratch.
// We save the stack to sessionStorage on every open/navigate/close and restore
// it shortly after auth init, re-opening the modal over the reloaded page.
const MODAL_STORAGE_KEY = 'track1st:detail-modal'

interface StoredModalState {
  type: DetailType | null
  id: number | null
  season?: number
  episode?: number
  stack: DetailEntry[]
  backdropUrl: string | null
  backdropClassName: string | null
}

const persistModal = (s: DetailModalState): void => {
  try {
    if (!s.isOpen || s.stack.length === 0) {
      sessionStorage.removeItem(MODAL_STORAGE_KEY)
      return
    }
    const data: StoredModalState = {
      type: s.type,
      id: s.id,
      season: s.season,
      episode: s.episode,
      stack: s.stack,
      backdropUrl: s.backdropUrl,
      backdropClassName: s.backdropClassName,
    }
    sessionStorage.setItem(MODAL_STORAGE_KEY, JSON.stringify(data))
  } catch {
    // storage unavailable (e.g. private mode) — the modal simply won't survive refresh
  }
}

// TODO(debug): temporary instrumentation to diagnose one-back-closes-everything.
const dbg = (...a: unknown[]) => console.debug('[DBG-modal]', ...a)

// The document title the underlying page had before the modal opened. Captured
// synchronously in open() because the detail page inside the overlay overrides
// document.title before any overlay effect can read it.
let baseTitle = ''

export const getDetailBaseTitle = (): string => baseTitle

export const setDetailBaseTitle = (title: string): void => {
    baseTitle = title
}

// The router pathname the modal was opened over (captured on the first open).
// DetailOverlay's close-time title restore is skipped when the router has since
// navigated elsewhere, so closing the modal after a real navigation can never
// clobber the new page's title with the stale base title.
let baseTitlePathname = ''

export const getDetailBasePathname = (): string => baseTitlePathname

// Stable key for a detail stack entry, shared by the overlay and the detail
// pages (used to remember each layer's document title across layer changes).
export const detailEntryKey = (type: string, id: number, season?: number, episode?: number): string =>
  `${type}:${id}:${season ?? ''}:${episode ?? ''}`

// Re-open the last-open modal from sessionStorage, if any. Called once after
// auth init so a user hitting refresh on a page (the pinned URL) returns with
// the exact same modal stack on top. Mirrors open(): pins one keep-alive
// history entry so Back/device-back pops layers via the popstate handler.
export const restoreDetailModal = (): void => {
  // Prefer an explicit modal param in the URL (bookmark/share), then fall back
  // to the sessionStorage snapshot (same-tab refresh).
  let stack: DetailEntry[] | null = null
  let backdropUrl: string | null = null
  let backdropClassName: string | null = null

  try {
    const fromUrl = decodeStack(new URL(window.location.href).searchParams.get(MODAL_PARAM) || '')
    if (fromUrl) stack = fromUrl
  } catch {
    // ignore
  }

  if (!stack) {
    let raw: string | null
    try {
      raw = sessionStorage.getItem(MODAL_STORAGE_KEY)
    } catch {
      return
    }
    if (!raw) return
    let data: StoredModalState
    try {
      data = JSON.parse(raw) as StoredModalState
    } catch {
      return
    }
    stack = Array.isArray(data.stack) && data.stack.length > 0 ? data.stack : null
    if (!stack) return
    backdropUrl = data.backdropUrl ?? null
    backdropClassName = data.backdropClassName ?? null
  }

  const top = stack[stack.length - 1]
  baseTitlePathname = window.location.pathname
  const cleanBase = stripModalParam(window.location.pathname + window.location.search + window.location.hash)
  const pushedUrl = withModalParam(cleanBase, encodeStack(stack))
  try {
    window.history.pushState(OPEN_PIN_STATE, '', pushedUrl)
  } catch {
    return
  }
  useDetailModalStore.setState({
    isOpen: true,
    type: top.type,
    id: top.id,
    season: top.season,
    episode: top.episode,
    stack,
    backdropUrl: backdropUrl ?? top.backdropUrl ?? null,
    backdropClassName: backdropClassName ?? top.backdropClassName ?? null,
    pinHref: cleanBase,
  })
}

// Remembered season per TV show id, kept for the current SPA session. Written
// whenever the user lands on or selects a season within a TV show's detail, and
// read on every subsequent mount so that navigating away (to an episode detail,
// on the modal overlay or via page navigation) and coming back restores the exact
// season they were on — instead of re-computing from progress each time.
const rememberedSeasons = new Map<number, number>()

const sameEntry = (a: DetailEntry | undefined, type: DetailType, id: number, season?: number, episode?: number): boolean =>
  !!a && a.type === type && a.id === id && a.season === season && a.episode === episode

const useDetailModalStore = create<DetailModalState>((set, get) => ({
  isOpen: false,
  isExiting: false,
  type: null,
  id: null,
  season: undefined,
  episode: undefined,
  stack: [],
  backdropUrl: null,
  backdropClassName: null,
  pinHref: null,

  setBackdropUrl: (url) => set((state) => {
    const stack = state.stack.length > 0
      ? state.stack.map((entry, idx) =>
          idx === state.stack.length - 1 ? { ...entry, backdropUrl: url } : entry
        )
      : state.stack
    return { backdropUrl: url, stack }
  }),
  setBackdropClassName: (className) => set((state) => {
    const stack = state.stack.length > 0
      ? state.stack.map((entry, idx) =>
          idx === state.stack.length - 1 ? { ...entry, backdropClassName: className } : entry
        )
      : state.stack
    return { backdropClassName: className, stack }
  }),

  open: (type, id, season, episode, options) => {
    const current = get()
    const replace = options?.replace === true
    // Underlying (param-free) URL captured on first open; used as pinHref and as
    // the base for the bookmarkable modal URL.
    const urlObj = new URL(window.location.href)
    urlObj.searchParams.delete(MODAL_PARAM)
    const cleanBase = urlObj.pathname + urlObj.search + urlObj.hash

    if (!current.isOpen) {
      baseTitle = document.title
      baseTitlePathname = window.location.pathname
      dbg('open first:', type, id, 'pinHref=', cleanBase)
    } else if (replace) {
      dbg('open replace:', type, id, 'prevStackLen=', current.stack.length)
    } else if (sameEntry(current.stack[current.stack.length - 1], type, id, season, episode)) {
      dbg('open ignored (same top):', type, id)
      return
    } else {
      dbg('open layer:', type, id, 'stackLen=', current.stack.length)
    }

    const stack = current.stack
    const stackWithBackdrop = stack.length > 0
      ? stack.map((entry, idx) =>
          idx === stack.length - 1 ? { ...entry, backdropUrl: current.backdropUrl, backdropClassName: current.backdropClassName } : entry
        )
      : stack
    const existing = stackWithBackdrop.findIndex((e) => sameEntry(e, type, id, season, episode))
    const nextStack: DetailEntry[] = replace
      ? [{ type, id, season, episode }]
      : existing !== -1
        ? stackWithBackdrop.slice(0, existing + 1)
        : [...stackWithBackdrop, { type, id, season, episode }]
    const top = nextStack[nextStack.length - 1]
    const encoded = encodeStack(nextStack)

    if (!current.isOpen) {
      // Pin one synthetic history entry whose URL carries the modal param, so
      // the address bar (and any bookmark) reflects the open detail while React
      // Router still renders the underlying page (no route change).
      const pushUrl = withModalParam(cleanBase, encoded)
      try {
        window.history.pushState(OPEN_PIN_STATE, '', pushUrl)
      } catch {
        // ignore
      }
      set({
        isOpen: true,
        type: top.type,
        id: top.id,
        season: top.season,
        episode: top.episode,
        stack: nextStack,
        backdropUrl: current.backdropUrl,
        pinHref: cleanBase,
      })
    } else {
      // Layer or replace: update the modal param in place (no new history entry).
      try {
        window.history.replaceState(window.history.state, '', withModalParam(window.location.href, encoded))
      } catch {
        // ignore
      }
      set({
        isOpen: true,
        type: top.type,
        id: top.id,
        season: top.season,
        episode: top.episode,
        stack: nextStack,
        backdropUrl: current.backdropUrl,
      })
    }
    persistModal(get())
  },

  // Deterministic one-step-back for the app's own controls (navbar back button,
  // Escape). The URL never changes while the modal is open, so popping a layer
  // here never involves browser history — it just slices the stack, revealing
  // the still-mounted layer underneath. A single press can therefore never
  // close the whole modal. Popping the last layer closes the modal and then
  // collapses the keep-alive entry with history.back() so a later browser/
  // device back lands on the real page instead of on the pin.
  back: () => {
    const s = get()
    if (!s.isOpen) return
    const last = s.stack.length <= 1
    s.goBack()
    if (last) {
      window.history.back()
    }
  },

  // Pop one layer of the modal stack. Reveals the previous entry, which has
  // stayed mounted underneath (its scroll and state intact). Popping the last
  // layer closes the modal; history is managed by DetailOverlay's popstate
  // handler, never here.
  goBack: () => {
    const s = get()
    if (!s.isOpen) return
    if (s.stack.length > 1) {
      const stack = s.stack.slice(0, -1)
      const prev = stack[stack.length - 1]
      dbg('goBack: layer ->', prev.type, prev.id, 'remaining=', stack.length)
      const prevBackdrop = prev.backdropUrl ?? null
      if (prevBackdrop && prev.type !== 'person') {
        const img = new window.Image()
        img.src = prevBackdrop
      }
      try {
        window.history.replaceState(window.history.state, '', withModalParam(window.location.href, encodeStack(stack)))
      } catch {
        // ignore
      }
      set({
        isOpen: true,
        type: prev.type,
        id: prev.id,
        season: prev.season,
        episode: prev.episode,
        stack,
        backdropUrl: prevBackdrop,
        backdropClassName: prev.backdropClassName ?? null,
      })
      persistModal(get())
    } else {
      dbg('goBack: last layer -> close')
      s.close()
    }
  },

  setRememberedSeason: (showId, season) => {
    rememberedSeasons.set(showId, season)
  },

  getRememberedSeason: (showId) => rememberedSeasons.get(showId) ?? null,

  setIsExiting: (value) => set({ isExiting: value }),

  close: () => {
    dbg('close called. histIdx=', (window.history.state as { idx?: number | null } | null)?.idx ?? null, 'location=', window.location.pathname + window.location.search + window.location.hash)
    // Strip the modal param from the address bar so the clean page URL remains.
    try {
      const url = new URL(window.location.href)
      if (url.searchParams.has(MODAL_PARAM)) {
        url.searchParams.delete(MODAL_PARAM)
        window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash)
      }
    } catch {
      // ignore
    }
    set({
      isOpen: false,
      type: null,
      id: null,
      season: undefined,
      episode: undefined,
      stack: [],
      backdropUrl: null,
      backdropClassName: null,
      pinHref: null,
    })
    persistModal(get())
  },
}))

export default useDetailModalStore
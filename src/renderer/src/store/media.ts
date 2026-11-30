import { create } from 'zustand'
import { type MediaItem, needsConversion } from '@core/media/model'
import { newId, nowIso } from '@core/util/id'
import { api } from '@/api/client'
import { countPages } from '@/features/media/presentation/pdfPages'

/** A presentation being imported right now (shown as a placeholder card). */
export interface PendingPresentation {
  id: string
  name: string
  /** PowerPoint/Keynote/Impress file that is being converted to PDF (can take a while). */
  converting: boolean
}

interface MediaState {
  items: MediaItem[]
  pendingPresentations: PendingPresentation[]
  load(): Promise<void>
  importFiles(files: File[]): Promise<MediaItem[]>
  /** Import (and convert) one presentation; rejects with a `presentation/<code>` error. */
  importPresentation(file: File): Promise<MediaItem>
  update(item: MediaItem): Promise<void>
  remove(id: string): Promise<void>
}

export function mediaUrl(item: MediaItem | undefined): string {
  return item ? api().media.url(item) : ''
}

/** Count the pages of a presentation's PDF and store the number (once, after import or sync). */
async function withPageCount(item: MediaItem): Promise<MediaItem> {
  if (item.kind !== 'presentation' || item.pageCount) return item
  try {
    const pageCount = await countPages(api().media.url(item))
    const next = { ...item, pageCount, updatedAt: nowIso() }
    await api().media.update(next)
    return next
  } catch (err) {
    console.warn('[media] counting presentation pages failed', item.name, err)
    return item
  }
}

export const useMedia = create<MediaState>((set, get) => ({
  items: [],
  pendingPresentations: [],
  load: async () => {
    const items = await api().media.list()
    set({ items })
    // Presentations that arrived without a page count (e.g. via the shared library) get one now.
    for (const item of items.filter((m) => m.kind === 'presentation' && !m.pageCount)) {
      void withPageCount(item).then((next) => {
        if (next !== item) set({ items: get().items.map((m) => (m.id === next.id ? next : m)) })
      })
    }
  },
  importFiles: async (files) => {
    const added = await api().media.importFiles(files)
    set({ items: [...get().items, ...added] })
    return added
  },
  importPresentation: async (file) => {
    const pending: PendingPresentation = {
      id: newId(),
      name: file.name.replace(/\.[^.]+$/, ''),
      converting: needsConversion(file.name)
    }
    set({ pendingPresentations: [...get().pendingPresentations, pending] })
    try {
      const item = await withPageCount(await api().media.importPresentation(file))
      set({ items: [...get().items, item] })
      return item
    } finally {
      set({ pendingPresentations: get().pendingPresentations.filter((p) => p.id !== pending.id) })
    }
  },
  update: async (item) => {
    set({ items: get().items.map((m) => (m.id === item.id ? item : m)) })
    await api().media.update(item)
  },
  remove: async (id) => {
    set({ items: get().items.filter((m) => m.id !== id) })
    await api().media.remove(id)
  }
}))

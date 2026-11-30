import type { BibleData } from '@core/bible/model'
import { getVerses, passageToSlides } from '@core/bible/passage'
import { formatReference, parseReference } from '@core/bible/reference'
import type { Song } from '@core/chordpro/model'
import type { OutputFrame } from '@core/live/frame'
import type { LiveState } from '@core/live/state'
import type { MediaItem } from '@core/media/model'
import { presentationSlides } from '@core/media/presentation'
import type { PlanItem, ServicePlan } from '@core/plan/model'
import type { AppSettings } from '@core/settings/model'
import { songToSlides, textToSlides } from '@core/slides/generate'
import type { Slide } from '@core/slides/model'
import { findTheme } from '@core/theme/defaults'
import type { Theme, ThemeBackground } from '@core/theme/model'
import { cs } from '@/i18n/cs'
import type { TextStyle } from '@core/theme/textStyle'

export interface LiveItem {
  id: string
  item: PlanItem
  title: string
  subtitle?: string
  slides: Slide[]
  themeId?: string
  /** A song's own text size / colour. */
  textStyle?: TextStyle
  /** Referenced song/media no longer exists, or the Bible translation is still loading. */
  problem?: 'missing' | 'loading' | 'invalid'
}

export interface LiveDeps {
  songs: Record<string, Song>
  bibles: Record<string, BibleData>
  /** Translations that failed to load – shown as missing instead of loading forever. */
  bibleFailed?: Record<string, boolean>
  media: MediaItem[]
  settings: AppSettings
}

export function buildLiveItem(item: PlanItem, deps: LiveDeps): LiveItem {
  const { settings } = deps
  switch (item.type) {
    case 'song': {
      const song = deps.songs[item.songId]
      if (!song) return { id: item.id, item, title: cs.live.songMissing, slides: [], problem: 'missing' }
      return {
        id: item.id,
        item,
        title: song.meta.title || cs.common.untitled,
        subtitle: song.meta.artist,
        themeId: song.themeId,
        ...(song.textScale !== undefined || song.textColor
          ? { textStyle: { scale: song.textScale, color: song.textColor } }
          : {}),
        slides: songToSlides(song, { linesPerSlide: settings.linesPerSlide, arrangement: item.arrangement })
      }
    }
    case 'bible': {
      const ref = parseReference(item.reference)
      if (!ref) return { id: item.id, item, title: item.reference, slides: [], problem: 'invalid' }
      const data = deps.bibles[item.translationId]
      const title = formatReference(ref)
      if (!data) {
        const problem = deps.bibleFailed?.[item.translationId] ? 'missing' : 'loading'
        return { id: item.id, item, title, slides: [], problem }
      }
      const slides = passageToSlides(getVerses(data, ref), ref, {
        maxChars: settings.bibleMaxChars,
        verseNumbers: settings.bibleVerseNumbers,
        label: data.abbreviation,
        lang: data.language === 'cs' ? 'cs' : 'en'
      })
      return { id: item.id, item, title, subtitle: data.abbreviation, slides }
    }
    case 'media': {
      const m = deps.media.find((x) => x.id === item.mediaId)
      if (!m) return { id: item.id, item, title: cs.live.mediaMissing, slides: [], problem: 'missing' }
      if (m.kind === 'presentation') {
        const slides = presentationSlides(m.id, m.pageCount)
        return {
          id: item.id,
          item,
          title: m.name,
          subtitle: `${cs.media.presentation.label} · ${cs.media.presentation.pages(slides.length)}`,
          slides
        }
      }
      return {
        id: item.id,
        item,
        title: m.name,
        subtitle: m.kind === 'video' ? cs.media.video : cs.media.image,
        slides: [{ id: 'media', kind: 'media', lines: [], mediaId: m.id }]
      }
    }
    case 'text':
      return {
        id: item.id,
        item,
        title: item.title || cs.plan.itemKinds.text,
        slides: textToSlides(item.title, item.body, settings.linesPerSlide)
      }
    case 'blank':
      return {
        id: item.id,
        item,
        title: cs.live.blankSlide,
        slides: [{ id: 'blank', kind: 'blank', lines: [] }]
      }
  }
}

/** Cache so unchanged plan items keep their identity between renders. */
const cache = new WeakMap<PlanItem, { deps: LiveDeps; value: LiveItem }>()

export function buildLiveItems(plan: ServicePlan | null | undefined, deps: LiveDeps): LiveItem[] {
  if (!plan) return []
  return plan.items.map((item) => {
    const hit = cache.get(item)
    if (
      hit &&
      hit.deps.songs === deps.songs &&
      hit.deps.bibles === deps.bibles &&
      hit.deps.bibleFailed === deps.bibleFailed &&
      hit.deps.media === deps.media &&
      hit.deps.settings === deps.settings
    ) {
      return hit.value
    }
    const value = buildLiveItem(item, deps)
    cache.set(item, { deps, value })
    return value
  })
}

export interface FrameInputs {
  live: LiveState
  items: LiveItem[]
  themes: Theme[]
  settings: AppSettings
  alert: string | null
  timer: { endsAt: number; label: string } | null
  backgroundOverride: ThemeBackground | null
  identify?: { label: string } | null
  seq: number
  mediaItems: MediaItem[]
  mediaUrl: (m: MediaItem) => string
}

export function buildFrame(i: FrameInputs): OutputFrame {
  const item = i.items.find((x) => x.id === i.live.itemId)
  const slide = item?.slides[i.live.slideIndex] ?? null
  const theme = findTheme(i.themes, item?.themeId ?? i.settings.defaultThemeId)
  const media: OutputFrame['media'] = {}
  const want = (id: string | undefined): void => {
    if (!id || media[id]) return
    const m = i.mediaItems.find((x) => x.id === id)
    if (m) media[id] = { url: i.mediaUrl(m), kind: m.kind }
  }
  want(slide?.mediaId)
  want(i.settings.logoMediaId)
  for (const bg of [theme.background, i.backgroundOverride]) {
    if (bg && (bg.kind === 'image' || bg.kind === 'video')) want(bg.mediaId)
  }
  return {
    media,
    seq: i.seq,
    slide,
    theme,
    ...(item?.textStyle ? { textStyle: item.textStyle } : {}),
    overlay: i.live.overlay,
    logoMediaId: i.settings.logoMediaId,
    backgroundOverride: i.backgroundOverride ?? undefined,
    alert: i.alert ? { text: i.alert } : null,
    timer: i.timer,
    identify: i.identify ?? null
  }
}

/** The live item as it was before a background sync changed it (see `pinLiveItem`). */
export interface PinnedLiveItem {
  item: LiveItem
  /** Position in the plan when it was pinned – used if the item was removed from the plan. */
  index: number
}

/**
 * Keep the item that is on screen exactly as it was: a sync from another computer must never
 * blank the projector or move it to a different slide. The pinned version is used in place of
 * the current one (or put back where it was, if the item disappeared) until the operator moves
 * to another item.
 */
export function withPinnedItem(items: LiveItem[], pinned: PinnedLiveItem | null): LiveItem[] {
  if (!pinned) return items
  const at = items.findIndex((i) => i.id === pinned.item.id)
  if (at >= 0) return items.map((i, n) => (n === at ? pinned.item : i))
  const out = [...items]
  out.splice(Math.min(pinned.index, out.length), 0, pinned.item)
  return out
}

/** Whether two versions of a plan item would look the same on screen. */
export function sameOnScreen(a: LiveItem | undefined, b: LiveItem | undefined): boolean {
  if (!a || !b) return a === b
  return (
    a.title === b.title && a.themeId === b.themeId && JSON.stringify(a.slides) === JSON.stringify(b.slides)
  )
}

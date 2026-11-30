import { toast } from 'sonner'
import { type MediaItem, mediaKindFromName, needsConversion } from '@core/media/model'
import { presentationErrorCode } from '@core/media/presentation'
import { nowIso } from '@core/util/id'
import { cs } from '@/i18n/cs'
import { addToLivePlan, projectNow, useLive } from '@/store/live'
import { useMedia } from '@/store/media'
import { useSettings } from '@/store/settings'
import { useUi } from '@/store/ui'

/**
 * Import picked/dropped files; unsupported ones are reported and skipped. Images and videos are
 * copied in one go, presentations one by one with their own progress toast (conversion is slow).
 */
export async function importMediaFiles(files: File[], onPending: (count: number) => void): Promise<void> {
  const unsupported = files.filter((f) => !mediaKindFromName(f.name))
  if (unsupported.length === 1) toast.error(cs.media.unsupported(unsupported[0]!.name))
  else if (unsupported.length > 1)
    toast.error(cs.media.unsupportedMany(unsupported.length), {
      description: unsupported.map((f) => f.name).join(', ')
    })
  const presentations = files.filter((f) => mediaKindFromName(f.name) === 'presentation')
  const plain = files.filter((f) => {
    const kind = mediaKindFromName(f.name)
    return kind === 'image' || kind === 'video'
  })
  await Promise.all([importPlainFiles(plain, onPending), importPresentations(presentations)])
}

async function importPlainFiles(supported: File[], onPending: (count: number) => void): Promise<void> {
  if (supported.length === 0) return
  onPending(supported.length)
  try {
    const added = await useMedia.getState().importFiles(supported)
    if (added.length > 0) toast.success(cs.media.imported(added.length))
    else toast.error(cs.media.importFailed)
  } catch (err) {
    console.error('Media import failed', err)
    toast.error(cs.media.importFailed)
  } finally {
    onPending(0)
  }
}

async function importPresentations(files: File[]): Promise<void> {
  for (const file of files) await importPresentationFile(file)
}

/** Import one presentation with a progress toast that turns into the result or a clear error. */
export async function importPresentationFile(file: File): Promise<MediaItem | null> {
  const t = cs.media.presentation
  const name = file.name.replace(/\.[^.]+$/, '')
  const converting = needsConversion(file.name)
  const toastId = toast.loading(converting ? t.convertingNamed(name) : t.addingNamed(name), {
    description: converting ? t.convertingHint : undefined
  })
  try {
    const item = await useMedia.getState().importPresentation(file)
    toast.success(t.ready(item.name), {
      id: toastId,
      description: item.pageCount ? t.pages(item.pageCount) : undefined
    })
    return item
  } catch (err) {
    console.error('Presentation import failed', err)
    const code = presentationErrorCode(err)
    const [title, description] =
      code === 'no-converter'
        ? [t.noConverter(name), t.noConverterHint]
        : code === 'timeout'
          ? [t.timeout(name), t.saveAsPdfHint]
          : code === 'invalid'
            ? [t.invalid(file.name), t.invalidHint]
            : code === 'failed'
              ? [t.failed(name), t.saveAsPdfHint]
              : [cs.media.importFailed, undefined]
    toast.error(title, { id: toastId, description, duration: 20_000 })
    return null
  }
}

const goLive = { label: cs.media.showInLive, onClick: () => useUi.getState().setView('live') }

export async function addMediaToPlan(m: MediaItem): Promise<void> {
  await addToLivePlan({ type: 'media', mediaId: m.id })
  toast.success(cs.media.addedToPlan(m.name), { action: goLive })
}

export async function projectMediaNow(m: MediaItem): Promise<void> {
  await projectNow({ type: 'media', mediaId: m.id })
  useUi.getState().setView('live')
}

export function toggleLogo(m: MediaItem): void {
  if (m.kind === 'presentation') return
  const isLogo = useSettings.getState().settings.logoMediaId === m.id
  void useSettings.getState().update({ logoMediaId: isLogo ? undefined : m.id })
  toast.success(isLogo ? cs.media.logoRemoved : cs.media.logoSet)
}

export function toggleBackground(m: MediaItem): void {
  if (m.kind === 'presentation') return
  const live = useLive.getState()
  const previous = live.backgroundOverride
  const active = previous !== null && 'mediaId' in previous && previous.mediaId === m.id
  live.setBackgroundOverride(active ? null : { kind: m.kind, mediaId: m.id, fallbackColor: '#000000' })
  toast.success(active ? cs.media.backgroundReset : cs.media.backgroundSet, {
    action: { label: cs.media.undo, onClick: () => useLive.getState().setBackgroundOverride(previous) }
  })
}

export function setLocalOnly(m: MediaItem, localOnly: boolean): void {
  void useMedia.getState().update({ ...m, localOnly, updatedAt: nowIso() })
}

export async function renameMedia(m: MediaItem, name: string): Promise<void> {
  const trimmed = name.trim()
  if (!trimmed || trimmed === m.name) return
  await useMedia.getState().update({ ...m, name: trimmed, updatedAt: nowIso() })
}

/** Delete a media item; it stops being the logo or the live background first. */
export async function deleteMedia(m: MediaItem): Promise<void> {
  if (useSettings.getState().settings.logoMediaId === m.id) {
    await useSettings.getState().update({ logoMediaId: undefined })
  }
  const bg = useLive.getState().backgroundOverride
  if (bg && 'mediaId' in bg && bg.mediaId === m.id) useLive.getState().setBackgroundOverride(null)
  await useMedia.getState().remove(m.id)
  toast.success(cs.media.deleted(m.name))
}

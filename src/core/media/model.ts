export type MediaKind = 'image' | 'video' | 'presentation'

export interface MediaItem {
  id: string
  name: string
  kind: MediaKind
  /** File name inside the app media folder. Presentations are always stored as `<id>.pdf`. */
  fileName: string
  mime: string
  size: number
  width?: number
  height?: number
  /** Presentations: number of pages of the stored PDF (counted after import). */
  pageCount?: number
  /** Not uploaded to the shared library (too large or explicitly local). */
  localOnly: boolean
  updatedAt: string
}

/** Supabase free tier upload limit per file. */
export const MAX_SYNC_MEDIA_BYTES = 50 * 1024 * 1024

export const PDF_MIME = 'application/pdf'

export const IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp'] as const
export const VIDEO_EXTENSIONS = ['mp4', 'webm', 'mov', 'm4v'] as const
/** Presentation formats converted to PDF when they are imported. */
export const CONVERTIBLE_PRESENTATION_EXTENSIONS = ['pptx', 'ppt', 'pps', 'ppsx', 'odp', 'key'] as const
/** Everything stored as a presentation (PDF as it is, the rest after conversion). */
export const PRESENTATION_EXTENSIONS = ['pdf', ...CONVERTIBLE_PRESENTATION_EXTENSIONS] as const

/** Lower-case extension without the dot ('' when there is none). Works with / and \ paths. */
export function extensionOf(name: string): string {
  const base = name.replace(/\\/g, '/').split('/').pop() ?? ''
  const dot = base.lastIndexOf('.')
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : ''
}

export function mediaKindFromName(name: string): MediaKind | null {
  const ext = extensionOf(name)
  if ((IMAGE_EXTENSIONS as readonly string[]).includes(ext)) return 'image'
  if ((VIDEO_EXTENSIONS as readonly string[]).includes(ext)) return 'video'
  if ((PRESENTATION_EXTENSIONS as readonly string[]).includes(ext)) return 'presentation'
  return null
}

/** PowerPoint / Keynote / Impress files that must be converted to PDF before they can be shown. */
export function needsConversion(name: string): boolean {
  return (CONVERTIBLE_PRESENTATION_EXTENSIONS as readonly string[]).includes(extensionOf(name))
}

export function mimeFromName(name: string): string {
  const map: Record<string, string> = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    mp4: 'video/mp4',
    m4v: 'video/mp4',
    webm: 'video/webm',
    mov: 'video/quicktime',
    pdf: PDF_MIME
  }
  return map[extensionOf(name)] ?? 'application/octet-stream'
}

/** True when the bytes look like a PDF (`%PDF-` within the first kilobyte, as readers accept). */
export function looksLikePdf(head: Uint8Array): boolean {
  const limit = Math.min(head.length, 1024) - 5
  for (let i = 0; i <= limit; i++) {
    if (
      head[i] === 0x25 &&
      head[i + 1] === 0x50 &&
      head[i + 2] === 0x44 &&
      head[i + 3] === 0x46 &&
      head[i + 4] === 0x2d
    )
      return true
  }
  return false
}

/** A valid page count (positive integer) or undefined. */
export function validPageCount(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value < 100_000
    ? value
    : undefined
}

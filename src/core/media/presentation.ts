import type { Slide } from '../slides/model'
import { validPageCount } from './model'

/**
 * Presentations (PowerPoint, Keynote, Impress, PDF) are stored as one PDF per media item and
 * projected page by page.
 */

/** One media slide per PDF page. Unknown page count → just the first page (counted later). */
export function presentationSlides(mediaId: string, pageCount: number | undefined): Slide[] {
  const count = validPageCount(pageCount) ?? 1
  return Array.from({ length: count }, (_, i) => ({
    id: `page#${i + 1}`,
    kind: 'media' as const,
    lines: [],
    mediaId,
    page: i + 1
  }))
}

/**
 * Why a presentation could not be imported:
 * - `no-converter` – neither PowerPoint, Keynote nor LibreOffice is installed;
 * - `failed` – a converter was found but did not produce a PDF;
 * - `timeout` – the conversion took too long;
 * - `invalid` – the file (or the converter's output) is not a PDF;
 * - `unsupported` – not a presentation file at all.
 */
export type PresentationErrorCode = 'no-converter' | 'failed' | 'timeout' | 'invalid' | 'unsupported'

const CODES: readonly PresentationErrorCode[] = [
  'no-converter',
  'failed',
  'timeout',
  'invalid',
  'unsupported'
]

/**
 * Electron passes only `message` of an error thrown in the main process to the renderer, so the
 * code travels inside it as `presentation/<code>: <detail>`.
 */
export class PresentationError extends Error {
  constructor(
    readonly code: PresentationErrorCode,
    detail = ''
  ) {
    super(`presentation/${code}${detail ? `: ${detail}` : ''}`)
    this.name = 'PresentationError'
  }
}

/** The code of a PresentationError, also after it crossed IPC (wrapped in another message). */
export function presentationErrorCode(err: unknown): PresentationErrorCode | null {
  if (err instanceof PresentationError) return err.code
  const message = err instanceof Error ? err.message : typeof err === 'string' ? err : ''
  const m = /presentation\/([a-z-]+)/.exec(message)
  const code = m?.[1] as PresentationErrorCode | undefined
  return code && CODES.includes(code) ? code : null
}

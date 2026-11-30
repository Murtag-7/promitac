import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { extensionOf, type MediaItem, mediaKindFromName, needsConversion } from '@core/media/model'
import { PresentationError } from '@core/media/presentation'
import type { ConvertedPdf } from './presentationConverter'

/** What the renderer sends: a local path (Electron drag & drop / picker) or the file's bytes. */
export interface PresentationImportInput {
  /** Original file name, e.g. "Ohlášky.pptx" – decides the format and the item's name. */
  name: string
  path?: string
  data?: ArrayBuffer | Uint8Array
}

export interface PresentationImportDeps {
  importPdf(pdfPath: string, originalName: string): Promise<MediaItem>
  convert(source: string): Promise<ConvertedPdf>
  tmpDir?: string
}

/**
 * Import one presentation: a PDF is stored as it is, PowerPoint/Keynote/Impress files are first
 * converted to PDF. Throws PresentationError (unsupported / invalid / no-converter / failed / timeout).
 */
export async function importPresentation(
  input: PresentationImportInput,
  deps: PresentationImportDeps
): Promise<MediaItem> {
  const name = typeof input?.name === 'string' ? input.name : ''
  if (mediaKindFromName(name) !== 'presentation') throw new PresentationError('unsupported', name)
  let uploadDir: string | null = null
  try {
    let source: string
    if (typeof input.path === 'string' && input.path) {
      source = input.path
    } else if (input.data instanceof ArrayBuffer || input.data instanceof Uint8Array) {
      // Bytes without a path (browser-style drop): write them to a temporary file first.
      uploadDir = await mkdtemp(join(deps.tmpDir ?? tmpdir(), 'promitac-upload-'))
      source = join(uploadDir, `prezentace.${extensionOf(name)}`)
      await writeFile(source, input.data instanceof Uint8Array ? input.data : new Uint8Array(input.data))
    } else {
      throw new PresentationError('invalid', name)
    }
    if (!needsConversion(name)) return await deps.importPdf(source, name)
    const converted = await deps.convert(source)
    try {
      return await deps.importPdf(converted.pdfPath, name)
    } finally {
      await converted.cleanup()
    }
  } finally {
    if (uploadDir) await rm(uploadDir, { recursive: true, force: true }).catch(() => undefined)
  }
}

import { ipcMain } from 'electron'
import { IPC } from '@shared/ipc'
import type { MediaRepo } from '../storage/mediaRepo'
import { importPresentation, type PresentationImportInput } from './importPresentation'
import { PresentationConverter } from './presentationConverter'

export interface PresentationIpcDeps {
  media: MediaRepo
  converter?: PresentationConverter
  /** Called after a presentation was added (e.g. to schedule a sync). */
  onMediaChanged?: () => void
}

/**
 * `media:import-presentation` – one file per call so the renderer can show progress and a clear
 * error per presentation. The error's message carries `presentation/<code>` across IPC.
 */
export function registerPresentationIpc(deps: PresentationIpcDeps): void {
  const converter =
    deps.converter ??
    new PresentationConverter(undefined, {
      onAttempt: (id) => console.info(`[media] converting presentation with ${id}`)
    })
  ipcMain.handle(IPC.mediaImportPresentation, async (_e, input: PresentationImportInput) => {
    try {
      const item = await importPresentation(input, {
        importPdf: (path, name) => deps.media.importPdf(path, name),
        convert: (source) => converter.convert(source)
      })
      deps.onMediaChanged?.()
      return item
    } catch (err) {
      console.warn('[media] presentation import failed:', err instanceof Error ? err.message : err)
      throw err
    }
  })
}

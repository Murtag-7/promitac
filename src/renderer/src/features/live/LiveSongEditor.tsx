import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Check } from 'lucide-react'
import type { Song } from '@core/chordpro/model'
import { serializeChordPro } from '@core/chordpro/serialize'
import { findTheme } from '@core/theme/defaults'
import { Button } from '@/components/ui/button'
import { cs } from '@/i18n/cs'
import { SlideEditor } from '@/features/songs/SlideEditor'
import { useLibrary } from '@/store/library'
import { useLive } from '@/store/live'
import { useSettings } from '@/store/settings'
import { useThemes } from '@/store/themes'

const SAVE_DELAY_MS = 400

/**
 * Edit the selected song without leaving Živě: the same slide editor as in Písně. Changes are
 * saved to the library right away and, when the song is on screen, show on the projector too.
 */
export function LiveSongEditor({ songId, onClose }: { songId: string; onClose: () => void }) {
  const stored = useLibrary((s) => s.songs[songId])
  const saveContent = useLibrary((s) => s.saveContent)
  const settings = useSettings((s) => s.settings)
  const themes = useThemes((s) => s.themes)
  const [draft, setDraft] = useState<Song | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const pending = useRef<Song | null>(null)

  const flush = async (): Promise<void> => {
    window.clearTimeout(timer.current)
    const song = pending.current
    pending.current = null
    if (!song) return
    try {
      await saveContent(songId, serializeChordPro(song))
    } catch {
      toast.error(cs.common.error)
    }
  }

  useEffect(() => {
    // Edits made here must reach the projector even if a sync pinned the on-screen version.
    useLive.getState().pinLiveItem(null)
    return () => void flush()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const song = draft ?? stored
  if (!song) return null
  const theme = findTheme(themes, song.themeId ?? settings.defaultThemeId)

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="live-song-editor">
      <header className="flex items-center gap-3 border-b border-line px-5 py-3">
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-screen font-[650] tracking-[-0.01em] text-ink">
            {cs.slideEditor.editTitle(song.meta.title || cs.common.untitled)}
          </h1>
          <p className="text-small text-ink-2">{cs.slideEditor.editHint}</p>
        </div>
        <Button
          variant="primary"
          onClick={() => {
            void flush()
            onClose()
          }}
        >
          <Check aria-hidden />
          {cs.slideEditor.done}
        </Button>
      </header>
      <SlideEditor
        song={song}
        linesPerSlide={settings.linesPerSlide}
        theme={theme}
        className="min-h-0 flex-1"
        onChange={(next) => {
          setDraft(next)
          pending.current = next
          window.clearTimeout(timer.current)
          timer.current = window.setTimeout(() => void flush(), SAVE_DELAY_MS)
        }}
      />
    </div>
  )
}

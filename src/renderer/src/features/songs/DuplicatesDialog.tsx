import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { CopyCheck, Trash2 } from 'lucide-react'
import type { Song } from '@core/chordpro/model'
import { firstLyricLine, songLyricsText } from '@core/chordpro/text'
import { findDuplicateGroups, type DuplicateGroup } from '@core/search/duplicates'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { cs } from '@/i18n/cs'
import { useLibrary } from '@/store/library'

const t = cs.songs.duplicates

function reasonLabel(group: DuplicateGroup): string {
  if (group.reason === 'title') return t.sameTitle
  const percent = Math.round(group.similarity * 100)
  return percent >= 100 ? t.sameText : t.similarText(percent)
}

function lyricLineCount(song: Song): number {
  return songLyricsText(song)
    .split('\n')
    .filter((l) => l.trim()).length
}

function SongRow({ song, onOpen }: { song: Song; onOpen: () => void }) {
  const remove = useLibrary((s) => s.remove)
  const [confirming, setConfirming] = useState(false)
  const title = song.meta.title || cs.common.untitled
  return (
    <li className="flex items-center gap-3 px-3 py-2.5" data-testid="duplicate-song">
      <div className="min-w-0 flex-1">
        <p className="truncate text-body font-[600] text-ink">{title}</p>
        <p className="truncate text-small text-ink-2">
          {[song.meta.artist, t.lines(lyricLineCount(song)), firstLyricLine(song)].filter(Boolean).join(', ')}
        </p>
      </div>
      <Button size="sm" variant="secondary" onClick={onOpen}>
        {t.openSong}
      </Button>
      <Button
        size="sm"
        variant={confirming ? 'danger' : 'secondary'}
        onBlur={() => setConfirming(false)}
        onClick={async () => {
          if (!confirming) {
            setConfirming(true)
            return
          }
          const content = useLibrary.getState().contents[song.id]
          try {
            await remove(song.id)
          } catch {
            toast.error(cs.common.error)
            return
          }
          toast(t.deleted(title), {
            action:
              content === undefined
                ? undefined
                : {
                    label: cs.common.undo,
                    onClick: () => void useLibrary.getState().saveContent(song.id, content)
                  }
          })
        }}
      >
        <Trash2 aria-hidden />
        {confirming ? t.confirmDelete : cs.common.delete}
      </Button>
    </li>
  )
}

/** Songs that are probably the same one, to tidy up a library merged from several sources. */
export function DuplicatesDialog({
  open,
  onOpenChange,
  onOpenSong
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onOpenSong: (id: string) => void
}) {
  const songs = useLibrary((s) => s.songs)
  const groups = useMemo(() => (open ? findDuplicateGroups(Object.values(songs)) : []), [open, songs])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={t.title} description={t.description} wide>
        {groups.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-10 text-center">
            <CopyCheck className="size-7 text-ink-3" aria-hidden />
            <p className="text-body font-[600] text-ink">{t.none}</p>
            <p className="max-w-sm text-small text-ink-2">{t.noneText}</p>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <p className="text-small text-ink-2">{t.groups(groups.length)}</p>
            {groups.map((group) => (
              <section
                key={group.songs.map((s) => s.id).join(':')}
                className="overflow-hidden rounded-card ring-1 ring-inset ring-line"
                aria-label={group.songs[0]?.meta.title}
                data-testid="duplicate-group"
              >
                <h3 className="border-b border-line bg-raised px-3 py-1.5 text-meta font-[650] text-ink-2">
                  {reasonLabel(group)}
                </h3>
                <ul className="divide-y divide-line">
                  {group.songs.map((song) => (
                    <SongRow
                      key={song.id}
                      song={song}
                      onOpen={() => {
                        onOpenSong(song.id)
                        onOpenChange(false)
                      }}
                    />
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

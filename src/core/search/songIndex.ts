import type { Song } from '../chordpro/model'
import { songLyricsText } from '../chordpro/text'
import { fold } from './normalize'

export interface SongSearchResult {
  id: string
  score: number
}

/**
 * Search form of a text: no case, no diacritics, punctuation turned into spaces, single spaces,
 * padded with a space on both sides so a phrase can be required to start at a word boundary.
 */
export function searchKey(text: string): string {
  const words = fold(text)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
  return words ? ` ${words} ` : ''
}

interface IndexedSong {
  id: string
  /** Title as typed, for alphabetical order among equally good matches. */
  title: string
  titleKey: string
  lyricsKey: string
  otherKey: string
}

function toIndexed(song: Song): IndexedSong {
  return {
    id: song.id,
    title: song.meta.title,
    titleKey: searchKey(song.meta.title),
    lyricsKey: searchKey(songLyricsText(song)),
    otherKey: searchKey([song.meta.artist ?? '', ...song.meta.tags].join(' '))
  }
}

/**
 * How well `song` matches the folded query `q` (no padding), 0 = not at all. The phrase must
 * appear as typed – same words, same order, starting at a word boundary; only the last word may
 * be unfinished (search while typing). No fuzzy or "similar" matches.
 */
function score(song: IndexedSong, q: string): number {
  const phrase = ` ${q}`
  if (song.titleKey === ` ${q} `) return 5
  if (song.titleKey.startsWith(phrase)) return 4
  if (song.titleKey.includes(phrase)) return 3
  if (song.lyricsKey.includes(phrase)) return 2
  if (song.otherKey.includes(phrase)) return 1
  return 0
}

/**
 * In-memory index of the song library for the search box: title, lyrics, artist and tags.
 * Matching ignores case, diacritics and punctuation but otherwise needs the exact phrase.
 */
export class SongIndex {
  private songs = new Map<string, IndexedSong>()

  get size(): number {
    return this.songs.size
  }

  /** Replace the whole index. With duplicate ids the last song wins. */
  setAll(songs: Song[]): void {
    this.songs = new Map(songs.map((s) => [s.id, toIndexed(s)]))
  }

  upsert(song: Song): void {
    this.songs.set(song.id, toIndexed(song))
  }

  remove(id: string): void {
    this.songs.delete(id)
  }

  /** Best matches first; an empty query returns [] (the UI then lists songs alphabetically). */
  search(query: string, limit = 50): SongSearchResult[] {
    const q = searchKey(query).trim()
    if (!q) return []
    const hits: Array<SongSearchResult & { title: string }> = []
    for (const song of this.songs.values()) {
      const s = score(song, q)
      if (s > 0) hits.push({ id: song.id, score: s, title: song.title })
    }
    hits.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title, 'cs'))
    return hits.slice(0, Math.max(0, limit)).map(({ id, score: s }) => ({ id, score: s }))
  }
}

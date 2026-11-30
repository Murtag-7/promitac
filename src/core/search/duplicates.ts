import type { Song } from '../chordpro/model'
import { songLyricsText } from '../chordpro/text'
import { searchKey } from './songIndex'

export interface DuplicateGroup {
  songs: Song[]
  /** Why the songs are together: the same title, or (nearly) the same lyrics. */
  reason: 'title' | 'lyrics'
  /** 0–1: the lowest lyrics similarity that joined the group (1 for identical lyrics). */
  similarity: number
}

/** Runs of three words; enough to tell "the same text" from "a shared phrase". */
const SHINGLE = 3
/** Songs with fewer shingles are compared by title only (too little text to judge). */
const MIN_SHINGLES = 6
/** Share of the shorter song's shingles found in the other one. */
const MIN_SIMILARITY = 0.7

function shingles(song: Song): Set<string> {
  const words = searchKey(songLyricsText(song)).trim().split(' ').filter(Boolean)
  const out = new Set<string>()
  for (let i = 0; i + SHINGLE <= words.length; i++) out.add(words.slice(i, i + SHINGLE).join(' '))
  return out
}

/**
 * Groups of songs that are probably the same song: the same title (ignoring case, diacritics and
 * punctuation) or lyrics that mostly overlap – also when one is a longer version of the other or
 * has chords or small changes. A shared opening phrase alone does not count.
 */
export function findDuplicateGroups(songs: Song[]): DuplicateGroup[] {
  const parent = songs.map((_, i) => i)
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)))
  const reason = new Map<number, { reason: DuplicateGroup['reason']; similarity: number }>()
  const link = (a: number, b: number, why: DuplicateGroup['reason'], similarity: number): void => {
    const ra = find(a)
    const rb = find(b)
    const prev = [reason.get(ra), reason.get(rb)].filter((x) => x !== undefined)
    const merged = {
      reason: prev.some((p) => p.reason === 'lyrics') || why === 'lyrics' ? 'lyrics' : 'title',
      similarity: Math.min(similarity, ...prev.map((p) => p.similarity))
    } as const
    if (ra !== rb) parent[rb] = ra
    reason.set(find(a), merged)
  }

  // Same title.
  const byTitle = new Map<string, number>()
  songs.forEach((s, i) => {
    const key = searchKey(s.meta.title)
    if (!key) return
    const first = byTitle.get(key)
    if (first === undefined) byTitle.set(key, i)
    else link(first, i, 'title', 1)
  })

  // Overlapping lyrics: only pairs that share a shingle are compared.
  const sets = songs.map(shingles)
  const owners = new Map<string, number[]>()
  sets.forEach((set, i) => {
    if (set.size < MIN_SHINGLES) return
    for (const sh of set) {
      const list = owners.get(sh)
      if (list) list.push(i)
      else owners.set(sh, [i])
    }
  })
  const shared = new Map<string, number>()
  for (const list of owners.values()) {
    if (list.length < 2 || list.length > 50) continue // very common phrases say nothing
    for (let x = 0; x < list.length; x++)
      for (let y = x + 1; y < list.length; y++) {
        const key = `${list[x]}:${list[y]}`
        shared.set(key, (shared.get(key) ?? 0) + 1)
      }
  }
  for (const [key, count] of shared) {
    const [a, b] = key.split(':').map(Number) as [number, number]
    const similarity = count / Math.min(sets[a]!.size, sets[b]!.size)
    if (similarity >= MIN_SIMILARITY) link(a, b, 'lyrics', similarity)
  }

  const groups = new Map<number, number[]>()
  songs.forEach((_, i) => {
    const root = find(i)
    const list = groups.get(root)
    if (list) list.push(i)
    else groups.set(root, [i])
  })
  const out: DuplicateGroup[] = []
  for (const [root, members] of groups) {
    if (members.length < 2) continue
    const info = reason.get(root) ?? { reason: 'title' as const, similarity: 1 }
    // The most complete version first – usually the one to keep.
    members.sort((a, b) => sets[b]!.size - sets[a]!.size)
    out.push({ songs: members.map((i) => songs[i]!), reason: info.reason, similarity: info.similarity })
  }
  return out.sort((a, b) => a.songs[0]!.meta.title.localeCompare(b.songs[0]!.meta.title, 'cs'))
}

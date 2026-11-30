import { splitLinesBalanced } from '../slides/generate'
import type { Segment, SectionType, Song, SongLine, SongSection } from './model'
import { nextSectionId } from './sections'
import { isBlankLyricLine, isChordOnlyLine, lineText } from './text'

/**
 * The song as the visual ("presentation-like") editor sees it: sections made of slides, each slide
 * a text box. Chords stay attached to their words while the text is edited; chord-only lines and
 * comments, which are never projected, travel with the slide they belong to.
 */
export interface EditableSlide {
  /** Every line of the slide, also the ones that are not projected (chord-only lines, comments). */
  lines: SongLine[]
}

export interface EditableSection {
  /** Id in the song the editor started from; '' for a section added in the editor. */
  id: string
  type: SectionType
  label?: string
  slides: EditableSlide[]
  /** Untouched sections are saved exactly as they were (no rewritten slide breaks). */
  dirty: boolean
}

/** Lines that end up on the screen. */
function projected(line: SongLine): boolean {
  return line.kind === 'lyrics' && !isBlankLyricLine(line) && !isChordOnlyLine(line)
}

function visibleText(line: SongLine): string {
  return lineText(line).trimEnd()
}

/** Text of a slide as it is projected: one line per row. */
export function slideText(slide: EditableSlide): string {
  return slide.lines.filter(projected).map(visibleText).join('\n')
}

/** Slides of one section, split the same way the projection splits them. */
function sectionSlides(section: SongSection, perSlide: number): EditableSlide[] {
  const slides: EditableSlide[] = []
  let pending: SongLine[] = []
  let run: SongLine[] = []
  const flush = (): void => {
    const shown = run.filter(projected)
    if (shown.length === 0) {
      pending.push(...run)
      run = []
      return
    }
    const sizes = splitLinesBalanced(shown.map(visibleText), perSlide).map((c) => c.length)
    const chunks: SongLine[][] = sizes.map(() => [])
    let chunk = 0
    let count = 0
    for (const line of run) {
      if (!projected(line)) {
        pending.push(line)
        continue
      }
      if (count === sizes[chunk]) {
        chunk++
        count = 0
      }
      chunks[chunk]!.push(...pending, line)
      pending = []
      count++
    }
    chunks[chunks.length - 1]!.push(...pending)
    pending = []
    slides.push(...chunks.map((lines) => ({ lines })))
    run = []
  }
  for (const line of section.lines) {
    if (isBlankLyricLine(line)) flush()
    else run.push(line)
  }
  flush()
  if (pending.length > 0) {
    const last = slides[slides.length - 1]
    if (last) last.lines.push(...pending)
    else slides.push({ lines: pending })
  }
  return slides
}

/** The song as editable sections and slides (`linesPerSlide`: the global setting). */
export function toEditable(song: Song, linesPerSlide: number): EditableSection[] {
  const perSlide = song.linesPerSlide ?? linesPerSlide
  return song.sections.map((s) => ({
    id: s.id,
    type: s.type,
    ...(s.label !== undefined ? { label: s.label } : {}),
    slides: sectionSlides(s, perSlide),
    dirty: false
  }))
}

// ---------------------------------------------------------------------------------------------
// Text edits that keep chords on their words

/**
 * For every offset in `a`, where it lands in `b` after the edit: unchanged characters keep their
 * place; a changed stretch maps to the start of its replacement (a retyped word keeps its chord).
 */
function offsetMapper(a: string, b: string): (offset: number) => number {
  const n = a.length
  const m = b.length
  const target = new Int32Array(n).fill(-1)
  if (n * m <= 4_000_000) {
    // Longest common subsequence of characters.
    const w = m + 1
    const table = new Uint16Array((n + 1) * w)
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--)
        table[i * w + j] =
          a[i] === b[j]
            ? table[(i + 1) * w + j + 1]! + 1
            : Math.max(table[(i + 1) * w + j]!, table[i * w + j + 1]!)
    let i = 0
    let j = 0
    while (i < n && j < m) {
      if (a[i] === b[j]) target[i++] = j++
      else if (table[(i + 1) * w + j]! >= table[i * w + j + 1]!) i++
      else j++
    }
  } else {
    // Very long texts: common prefix and suffix are enough.
    let p = 0
    while (p < n && p < m && a[p] === b[p]) target[p] = p++
    let s = 0
    while (s < n - p && s < m - p && a[n - 1 - s] === b[m - 1 - s]) {
      target[n - 1 - s] = m - 1 - s
      s++
    }
  }
  return (offset) => {
    if (offset < n && target[offset]! >= 0) return target[offset]!
    for (let k = Math.min(offset, n) - 1; k >= 0; k--) if (target[k]! >= 0) return target[k]! + 1
    return 0
  }
}

function lineWithChords(text: string, chords: Array<{ col: number; chord: string }>): SongLine {
  const sorted = [...chords].sort((x, y) => x.col - y.col)
  const segments: Segment[] = []
  let from = 0
  let chord: string | null = null
  for (const c of sorted) {
    const col = Math.max(0, Math.min(c.col, text.length))
    if (col > from || chord !== null) segments.push({ chord, text: text.slice(from, col) })
    from = col
    chord = c.chord
  }
  segments.push({ chord, text: text.slice(from) })
  return { kind: 'lyrics', segments: segments.filter((s, i) => i === 0 || s.chord !== null || s.text) }
}

/**
 * New slide text from the editor. Chords move with the words they belong to (also when a line is
 * broken with Enter); an empty line starts a new slide, so the result can be several slides.
 */
export function withSlideText(slide: EditableSlide, text: string): EditableSlide[] {
  const shown = slide.lines.filter(projected)
  const oldLines = shown.map(visibleText)
  const oldText = oldLines.join('\n')
  const newText = text.replace(/\r\n?/g, '\n')
  const map = offsetMapper(oldText, newText)

  // Chords and hidden lines of the old slide, as offsets in the old text.
  const chords: Array<{ pos: number; chord: string }> = []
  const hidden: Array<{ pos: number; line: SongLine }> = []
  let start = 0
  let shownIndex = 0
  for (const line of slide.lines) {
    if (!projected(line)) {
      const pos = shownIndex < oldLines.length ? start : oldText.length + 1
      hidden.push({ pos, line })
      continue
    }
    const length = oldLines[shownIndex]!.length
    let col = 0
    for (const seg of line.kind === 'lyrics' ? line.segments : []) {
      if (seg.chord !== null) chords.push({ pos: start + Math.min(col, length), chord: seg.chord })
      col += seg.text.length
    }
    start += length + 1
    shownIndex++
  }

  // Trailing spaces are never stored, and a last empty row is just a line being started (one
  // Enter at the end); only a real empty line between texts, or Enter twice, makes a new slide.
  const rawRows = newText.split('\n')
  const rowStarts: number[] = []
  let at = 0
  for (const row of rawRows) {
    rowStarts.push(at)
    at += row.length + 1
  }
  const rows = rawRows.map((row) => row.trimEnd())
  if (rows.length > 1 && rows[rows.length - 1] === '') {
    rows.pop()
    rowStarts.pop()
  }
  const rowOf = (pos: number): number => {
    let r = 0
    while (r + 1 < rows.length && rowStarts[r + 1]! <= pos) r++
    return r
  }

  const rowChords = rows.map(() => [] as Array<{ col: number; chord: string }>)
  for (const c of chords) {
    let r = rowOf(map(c.pos))
    let col = map(c.pos) - rowStarts[r]!
    // A chord that lands on an empty row belongs to the next line with text.
    while (r < rows.length && rows[r]!.trim() === '') {
      r++
      col = 0
    }
    if (r < rows.length) rowChords[r]!.push({ col, chord: c.chord })
  }
  const rowHidden = rows.map(() => [] as SongLine[])
  const trailingHidden: SongLine[] = []
  for (const h of hidden) {
    if (h.pos > oldText.length) trailingHidden.push(h.line)
    else rowHidden[rowOf(map(h.pos))]!.push(h.line)
  }

  // Empty rows separate slides; trailing empty rows leave one empty slide to type into.
  const slides: EditableSlide[] = []
  let current: SongLine[] = []
  let pendingBreak = false
  rows.forEach((row, r) => {
    if (row.trim() === '') {
      current.push(...rowHidden[r]!)
      if (current.some(projected)) pendingBreak = true
      return
    }
    if (pendingBreak) {
      slides.push({ lines: current })
      current = []
      pendingBreak = false
    }
    current.push(...rowHidden[r]!, lineWithChords(row, rowChords[r]!))
  })
  current.push(...trailingHidden)
  slides.push({ lines: current })
  if (pendingBreak) slides.push({ lines: [] })
  return slides
}

// ---------------------------------------------------------------------------------------------
// Sections

export function changeSectionType(
  sections: EditableSection[],
  index: number,
  type: SectionType
): EditableSection[] {
  return sections.map((s, i) => (i === index ? { ...s, type } : s))
}

/** A new section with one empty slide at the end (saved once it has text). */
export function addSection(sections: EditableSection[], type: SectionType): EditableSection[] {
  return [...sections, { id: '', type, slides: [{ lines: [] }], dirty: true }]
}

export function removeSection(sections: EditableSection[], index: number): EditableSection[] {
  return sections.filter((_, i) => i !== index)
}

/**
 * The song with the editor's sections. Sections keep their ids unless their type changed (then a
 * fitting free id is chosen); the projection order follows renamed sections, drops removed ones
 * and gets new sections at the end. Empty sections are not saved.
 */
export function fromEditable(song: Song, sections: EditableSection[]): Song {
  const originals = new Map(song.sections.map((s) => [s.id, s]))
  const keeps = (s: EditableSection): boolean => originals.get(s.id)?.type === s.type
  const taken = sections.filter(keeps).map((s) => s.id)
  const renamed = new Map<string, string>()
  const added: string[] = []
  const out: SongSection[] = []

  for (const s of sections) {
    const original = originals.get(s.id)
    let lines: SongLine[]
    if (!s.dirty && original) {
      lines = original.lines
    } else {
      lines = []
      for (const slide of s.slides) {
        if (slide.lines.length === 0) continue
        if (lines.length > 0) lines.push({ kind: 'lyrics', segments: [] })
        lines.push(...slide.lines)
      }
    }
    if (!lines.some((l) => l.kind === 'lyrics' && !isBlankLyricLine(l))) {
      if (!original || s.dirty) continue
    }
    const id = keeps(s) ? s.id : nextSectionId(s.type, taken)
    if (!keeps(s)) taken.push(id)
    if (original && id !== s.id) renamed.set(s.id, id)
    if (!original) added.push(id)
    out.push({ id, type: s.type, ...(s.label !== undefined ? { label: s.label } : {}), lines })
  }

  const kept = new Set(out.map((s) => s.id))
  const arrangement =
    song.arrangement.length === 0
      ? []
      : [...song.arrangement.map((id) => renamed.get(id) ?? id).filter((id) => kept.has(id)), ...added]
  return { ...song, sections: out, arrangement }
}

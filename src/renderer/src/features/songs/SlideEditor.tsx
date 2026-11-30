import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Minus, Plus, Trash2, TriangleAlert } from 'lucide-react'
import {
  addSection,
  changeSectionType,
  fromEditable,
  removeSection,
  slideText,
  toEditable,
  withSlideText,
  type EditableSection
} from '@core/chordpro/edit'
import {
  SECTION_TYPES,
  TEXT_SCALE_MAX,
  TEXT_SCALE_MIN,
  type SectionType,
  type Song
} from '@core/chordpro/model'
import { serializeChordPro } from '@core/chordpro/serialize'
import { splitLinesBalanced } from '@core/slides/generate'
import { FONTS, type Theme } from '@core/theme/model'
import { Button } from '@/components/ui/button'
import { Select } from '@/components/ui/select'
import { SECTION_DOT } from '@/components/common/SectionBadge'
import { cs } from '@/i18n/cs'
import { cn } from '@/lib/cn'

const t = cs.slideEditor

const SWATCHES: Array<{ key: string; color: string }> = [
  { key: 'white', color: '#ffffff' },
  { key: 'cream', color: '#fff4d6' },
  { key: 'yellow', color: '#ffd54f' },
  { key: 'blue', color: '#9ad1ff' }
]

const SCALE_STEP = 0.1
/** Enter twice at the end of a slide. */
const ENDS_WITH_EMPTY_LINE = /\S[^\S\n]*\n[^\S\n]*\n\s*$/
/** A line break followed by an empty line (removed while the box is being typed into). */
const EMPTY_ROW_INSIDE = /\n[^\S\n]*(?=\n)/g
/** An empty line between two lines of text: a slide break. */
const HAS_EMPTY_LINE = /\S[^\S\n]*\n[^\S\n]*\n\s*\S/

/** Comparable form of a song: what the editor emitted comes back from the parent unchanged. */
const fingerprint = (song: Song): string => serializeChordPro(song, { includeAppMeta: false })

/** "Sloka 2", "Refrén", "Refrén 2" – numbered by position among sections of the same type. */
function sectionNames(sections: EditableSection[]): string[] {
  const seen = new Map<SectionType, number>()
  const totals = new Map<SectionType, number>()
  for (const s of sections) totals.set(s.type, (totals.get(s.type) ?? 0) + 1)
  return sections.map((s) => {
    if (s.label) return s.label
    const n = (seen.get(s.type) ?? 0) + 1
    seen.set(s.type, n)
    const base = cs.sections[s.type]
    if (s.type === 'verse') return `${base} ${n}`
    return (totals.get(s.type) ?? 0) > 1 && n > 1 ? `${base} ${n}` : base
  })
}

/**
 * The song as slides you can type into, like a presentation: Enter breaks a line, Enter twice
 * starts a new slide, section types and text size/colour are one click away. Chords stay with
 * their words (see core/chordpro/edit). Emits a whole new song on every change.
 */
export function SlideEditor({
  song,
  linesPerSlide,
  theme,
  onChange,
  uncertain = [],
  className
}: {
  song: Song
  linesPerSlide: number
  /** Theme the song is projected with – the boxes use its font and colour. */
  theme: Theme
  onChange: (song: Song) => void
  /** Words the OCR was not sure about (import): their slides get a "check" mark. */
  uncertain?: string[]
  className?: string
}) {
  const [base, setBase] = useState(song)
  const [sections, setSections] = useState(() => toEditable(song, linesPerSlide))
  const emitted = useRef(fingerprint(song))
  const [focus, setFocus] = useState<{ section: number; slide: number; at: 'start' | 'end' } | null>(null)
  // What is typed in the focused box, as typed: the model drops trailing spaces and a last empty
  // line, which would otherwise disappear under the cursor.
  const [draft, setDraft] = useState<{ key: string; text: string } | null>(null)
  const boxes = useRef(new Map<string, HTMLTextAreaElement>())

  // A change made elsewhere (code view, title field, another computer): start from that version.
  useEffect(() => {
    const print = fingerprint(song)
    if (print === emitted.current) return
    emitted.current = print
    setBase(song)
    setSections(toEditable(song, linesPerSlide))
    setDraft(null)
  }, [song, linesPerSlide])

  useEffect(() => {
    if (!focus) return
    const el = boxes.current.get(`${focus.section}:${focus.slide}`)
    if (!el) return
    el.focus()
    const pos = focus.at === 'start' ? 0 : el.value.length
    el.setSelectionRange(pos, pos)
    setFocus(null)
  }, [focus, sections])

  const emit = (nextSections: EditableSection[], nextBase: Song = base): void => {
    setDraft(null)
    setSections(nextSections)
    setBase(nextBase)
    const next = fromEditable(nextBase, nextSections)
    emitted.current = fingerprint(next)
    onChange(next)
  }

  const updateSection = (index: number, patch: Partial<EditableSection>): EditableSection[] =>
    sections.map((s, i) => (i === index ? { ...s, ...patch, dirty: true } : s))

  const replaceSlide = (si: number, ki: number, text: string): number => {
    const section = sections[si]!
    const replaced = withSlideText(section.slides[ki]!, text)
    const slides = [...section.slides.slice(0, ki), ...replaced, ...section.slides.slice(ki + 1)]
    emit(updateSection(si, { slides }))
    return replaced.length
  }

  /**
   * While typing, Enter only adds a line: an empty line in the middle (a line about to be typed)
   * splits the slide when the box is left. Enter twice at the end starts the next slide at once.
   */
  const setSlideText = (si: number, ki: number, text: string): void => {
    const nextSlide = ENDS_WITH_EMPTY_LINE.test(text)
    const count = replaceSlide(si, ki, nextSlide ? text : text.replace(EMPTY_ROW_INSIDE, ''))
    if (count > 1) setFocus({ section: si, slide: ki + count - 1, at: 'start' })
    else setDraft({ key: `${si}:${ki}`, text })
  }

  const leaveSlide = (si: number, ki: number): void => {
    if (draft?.key !== `${si}:${ki}`) return
    if (HAS_EMPTY_LINE.test(draft.text)) replaceSlide(si, ki, draft.text)
    else setDraft(null)
  }

  const mergeWithPrevious = (si: number, ki: number): void => {
    const section = sections[si]!
    const prev = section.slides[ki - 1]!
    const cur = section.slides[ki]!
    const merged = { lines: [...prev.lines, ...cur.lines] }
    const slides = [...section.slides.slice(0, ki - 1), merged, ...section.slides.slice(ki + 1)]
    emit(updateSection(si, { slides }))
    setFocus({ section: si, slide: ki - 1, at: 'end' })
  }

  const names = sectionNames(sections)
  const perSlide = base.linesPerSlide ?? linesPerSlide
  const scale = base.textScale ?? 1
  const color = base.textColor ?? theme.text.color
  const setStyle = (patch: Partial<Pick<Song, 'textScale' | 'textColor'>>): void => {
    const next: Song = { ...base, ...patch }
    if (next.textScale === 1) delete next.textScale
    if (!next.textColor) delete next.textColor
    emit(sections, next)
  }

  const checkWords = useMemo(() => uncertain.map((w) => w.trim()).filter(Boolean), [uncertain])
  const needsCheck = (text: string): boolean => checkWords.some((w) => text.includes(w))
  const font = FONTS[theme.text.font]?.css

  return (
    <div className={cn('flex min-h-0 flex-col', className)}>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-line px-4 py-2.5">
        <div className="flex items-center gap-1.5" role="group" aria-label={t.textSize}>
          <span className="mr-1 text-small font-[600] text-ink-2">{t.textSize}</span>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={t.smaller}
            disabled={scale <= TEXT_SCALE_MIN}
            onClick={() => setStyle({ textScale: Math.max(TEXT_SCALE_MIN, round(scale - SCALE_STEP)) })}
          >
            <Minus aria-hidden />
          </Button>
          <button
            type="button"
            className="press tabular h-8 min-w-14 rounded-control px-2 text-small font-[600] text-ink hover:bg-raised"
            title={t.themeColor}
            onClick={() => setStyle({ textScale: 1 })}
            data-testid="text-scale"
          >
            {t.sizeValue(Math.round(scale * 100))}
          </button>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={t.larger}
            disabled={scale >= TEXT_SCALE_MAX}
            onClick={() => setStyle({ textScale: Math.min(TEXT_SCALE_MAX, round(scale + SCALE_STEP)) })}
          >
            <Plus aria-hidden />
          </Button>
        </div>
        <div className="flex items-center gap-1.5" role="radiogroup" aria-label={t.textColor}>
          <span className="mr-1 text-small font-[600] text-ink-2">{t.textColor}</span>
          <button
            type="button"
            role="radio"
            aria-checked={!base.textColor}
            onClick={() => setStyle({ textColor: undefined })}
            className={cn(
              'press h-8 rounded-full px-3 text-small font-[550] text-ink-2 ring-1 ring-inset ring-line hover:text-ink hover:ring-line-strong',
              !base.textColor && 'text-ink ring-2 ring-light'
            )}
          >
            {t.themeColor}
          </button>
          {SWATCHES.map((s) => (
            <ColorChip
              key={s.key}
              label={t.colors[s.key] ?? s.key}
              color={s.color}
              checked={base.textColor === s.color}
              onClick={() => setStyle({ textColor: s.color })}
            />
          ))}
          <label
            className="press relative grid size-8 cursor-pointer place-items-center rounded-full ring-1 ring-inset ring-line hover:ring-line-strong"
            title={t.customColor}
          >
            <span
              aria-hidden
              className="size-5 rounded-full"
              style={{
                background: 'conic-gradient(#f87171, #fbbf24, #a3e635, #22d3ee, #818cf8, #f472b6, #f87171)'
              }}
            />
            <input
              type="color"
              aria-label={t.customColor}
              value={color}
              onChange={(e) => setStyle({ textColor: e.target.value.toLowerCase() })}
              className="absolute inset-0 cursor-pointer opacity-0"
            />
          </label>
        </div>
      </div>
      <p className="border-b border-line px-4 py-2 text-meta text-ink-2 [text-wrap:pretty]">{t.hint}</p>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {sections.length === 0 ? <p className="mb-4 text-small text-ink-2">{t.noSections}</p> : null}
        <ol className="flex flex-col gap-5">
          {sections.map((section, si) => (
            <li key={si} className="flex flex-col gap-2" data-testid="editor-section">
              <div className="flex items-center gap-2">
                <span aria-hidden className={cn('size-2 rounded-full', SECTION_DOT[section.type])} />
                <span className="text-small font-[650] text-ink">{names[si]}</span>
                <Select<SectionType>
                  aria-label={`${t.sectionType}: ${names[si]}`}
                  value={section.type}
                  onValueChange={(type) => emit(changeSectionType(sections, si, type))}
                  options={SECTION_TYPES.map((type) => ({ value: type, label: cs.sections[type] }))}
                  className="h-8 w-40"
                />
                <div className="flex-1" />
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`${t.removeSection}: ${names[si]}`}
                  title={t.removeSection}
                  onClick={() => {
                    const before = { sections, base }
                    emit(removeSection(sections, si))
                    toast(t.sectionRemoved(names[si] ?? ''), {
                      action: { label: cs.common.undo, onClick: () => emit(before.sections, before.base) }
                    })
                  }}
                >
                  <Trash2 aria-hidden />
                </Button>
              </div>
              {section.slides.map((slide, ki) => {
                const key = `${si}:${ki}`
                const text = slideText(slide)
                const value = draft?.key === key ? draft.text : text
                const chordsOnly = text === '' && slide.lines.length > 0
                const label = t.slideLabel(names[si] ?? '', ki + 1)
                const check = text !== '' && needsCheck(text)
                const rowsOnScreen = text ? text.split('\n') : []
                const splitsInto =
                  rowsOnScreen.length > perSlide ? splitLinesBalanced(rowsOnScreen, perSlide).length : 1
                return (
                  <div key={ki} className="group relative">
                    <textarea
                      ref={(el) => {
                        if (el) boxes.current.set(key, el)
                        else boxes.current.delete(key)
                      }}
                      aria-label={label}
                      value={value}
                      onBlur={() => leaveSlide(si, ki)}
                      placeholder={chordsOnly ? t.chordsOnly : t.emptySlide}
                      spellCheck={false}
                      onChange={(e) => setSlideText(si, ki, e.target.value)}
                      onKeyDown={(e) => {
                        const el = e.currentTarget
                        if (
                          e.key === 'Backspace' &&
                          ki > 0 &&
                          el.selectionStart === 0 &&
                          el.selectionEnd === 0
                        ) {
                          e.preventDefault()
                          mergeWithPrevious(si, ki)
                        }
                      }}
                      rows={Math.max(2, value.split('\n').length)}
                      className={cn(
                        'block w-full resize-none rounded-card bg-black px-6 py-5 text-center leading-snug ring-1 ring-inset ring-line placeholder:text-white/35 focus:outline-none focus-visible:ring-2 focus-visible:ring-light',
                        check && 'ring-2 ring-warn/70'
                      )}
                      style={
                        {
                          fontFamily: font,
                          fontWeight: theme.text.weight,
                          color,
                          fontSize: `${Math.round(19 * scale)}px`,
                          textAlign: theme.text.align,
                          fieldSizing: 'content'
                        } as React.CSSProperties
                      }
                    />
                    <span className="pointer-events-none absolute left-3 top-2 text-meta text-white/45">
                      {ki + 1}
                    </span>
                    {splitsInto > 1 ? (
                      <span className="pointer-events-none absolute bottom-2 right-3 text-meta text-white/55">
                        {t.splitsInto(splitsInto, perSlide)}
                      </span>
                    ) : null}
                    {check ? (
                      <span className="pointer-events-none absolute bottom-2 left-3 flex items-center gap-1 text-meta font-[600] text-warn">
                        <TriangleAlert className="size-3.5" aria-hidden />
                        {t.check}
                      </span>
                    ) : null}
                    <button
                      type="button"
                      aria-label={`${t.removeSlide}: ${label}`}
                      title={t.removeSlide}
                      onClick={() =>
                        emit(updateSection(si, { slides: section.slides.filter((_, i) => i !== ki) }))
                      }
                      className="press absolute right-2 top-2 grid size-8 place-items-center rounded-control text-white/55 opacity-0 hover:bg-white/10 hover:text-white focus-visible:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100"
                    >
                      <Trash2 className="size-4" aria-hidden />
                    </button>
                  </div>
                )
              })}
              <Button
                size="sm"
                variant="ghost"
                className="self-start"
                onClick={() => {
                  emit(updateSection(si, { slides: [...section.slides, { lines: [] }] }))
                  setFocus({ section: si, slide: section.slides.length, at: 'start' })
                }}
              >
                <Plus aria-hidden />
                {t.addSlide}
              </Button>
            </li>
          ))}
        </ol>
        <div className="mt-6 flex items-center gap-2 border-t border-line pt-4">
          <span className="text-small font-[600] text-ink-2">{t.addSection}:</span>
          {(['verse', 'chorus', 'prechorus', 'bridge'] as const).map((type) => (
            <Button
              key={type}
              size="sm"
              onClick={() => {
                emit(addSection(sections, type))
                setFocus({ section: sections.length, slide: 0, at: 'start' })
              }}
            >
              <Plus aria-hidden />
              {cs.sections[type]}
            </Button>
          ))}
        </div>
      </div>
    </div>
  )
}

function round(n: number): number {
  return Math.round(n * 100) / 100
}

function ColorChip({
  label,
  color,
  checked,
  onClick
}: {
  label: string
  color: string
  checked: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn(
        'press grid size-8 place-items-center rounded-full ring-1 ring-inset ring-line hover:ring-line-strong',
        checked && 'ring-2 ring-light'
      )}
    >
      <span
        aria-hidden
        className="size-5 rounded-full ring-1 ring-inset ring-black/30"
        style={{ background: color }}
      />
    </button>
  )
}

import { parseChordPro } from './parse'
import { serializeChordPro } from './serialize'
import type { Song } from './model'
import {
  addSection,
  changeSectionType,
  fromEditable,
  removeSection,
  slideText,
  toEditable,
  withSlideText
} from './edit'
import { songToSlides } from '../slides/generate'

const song = (text: string): Song => ({ ...parseChordPro(text), id: 's1', updatedAt: '' })
const cp = (s: Song): string => serializeChordPro(s, { includeAppMeta: false })

const SONG = song(`{title: Slunce}
{start_of_verse: V1}
[G]Slunce [D]vychází nad krajem
[Em]a já zpívám dál
tvé jméno chválím každý den
ty jsi můj Pán
světlo nad městem
září do tmy
{end_of_verse}

{start_of_chorus: C}
[C]Haleluja, [G]Haleluja
amen
{end_of_chorus}`)

describe('toEditable', () => {
  it('shows each section as the slides that will be projected', () => {
    const sections = toEditable(SONG, 4)
    expect(sections.map((s) => [s.id, s.type, s.slides.map(slideText)])).toEqual([
      [
        'V1',
        'verse',
        [
          'Slunce vychází nad krajem\na já zpívám dál\ntvé jméno chválím každý den',
          'ty jsi můj Pán\nsvětlo nad městem\nzáří do tmy'
        ]
      ],
      ['C', 'chorus', ['Haleluja, Haleluja\namen']]
    ])
  })

  it('round-trips an untouched song unchanged', () => {
    expect(cp(fromEditable(SONG, toEditable(SONG, 4)))).toBe(cp(SONG))
  })
})

describe('withSlideText – chords stay on their words', () => {
  const first = (): ReturnType<typeof toEditable>[number]['slides'][number] =>
    toEditable(SONG, 4)[0]!.slides[0]!

  it('keeps chords when a typo is fixed', () => {
    const [slide] = withSlideText(first(), slideText(first()).replace('vychází', 'vycházi'))
    expect(slideText(slide!)).toContain('vycházi')
    const edited = fromEditable(SONG, [{ ...toEditable(SONG, 4)[0]!, slides: [slide!], dirty: true }])
    expect(cp(edited)).toContain('[G]Slunce [D]vycházi nad krajem')
  })

  it('puts the chord at the start of a retyped word', () => {
    const [slide] = withSlideText(first(), slideText(first()).replace('vychází', 'zapadá'))
    const edited = fromEditable(SONG, [{ ...toEditable(SONG, 4)[0]!, slides: [slide!], dirty: true }])
    expect(cp(edited)).toContain('[G]Slunce [D]zapadá nad krajem')
  })

  it('moves chords with the text when a line is broken with Enter', () => {
    const text = slideText(first()).replace('Slunce vychází', 'Slunce\nvychází')
    const [slide] = withSlideText(first(), text)
    const edited = fromEditable(SONG, [{ ...toEditable(SONG, 4)[0]!, slides: [slide!], dirty: true }])
    expect(cp(edited)).toContain('[G]Slunce\n[D]vychází nad krajem')
  })

  it('splits into two slides at an empty line (Enter twice)', () => {
    const text = slideText(first()).replace('dál\n', 'dál\n\n')
    const slides = withSlideText(first(), text)
    expect(slides.map(slideText)).toEqual([
      'Slunce vychází nad krajem\na já zpívám dál',
      'tvé jméno chválím každý den'
    ])
  })

  it('keeps an empty slide while it is being typed into', () => {
    const slides = withSlideText(first(), `${slideText(first())}\n\n`)
    expect(slides).toHaveLength(2)
    expect(slideText(slides[1]!)).toBe('')
  })

  it('treats one Enter at the end as a line being typed, not as a new slide', () => {
    const slides = withSlideText(first(), `${slideText(first())}\n`)
    expect(slides).toHaveLength(1)
    expect(slideText(slides[0]!)).toBe(slideText(first()))
  })

  it('does not store spaces typed at the end of a line', () => {
    const [slide] = withSlideText(first(), slideText(first()).replace('dál', 'dál a '))
    expect(slideText(slide!)).toContain('a já zpívám dál a\n')
    const edited = fromEditable(SONG, [{ ...toEditable(SONG, 4)[0]!, slides: [slide!], dirty: true }])
    expect(cp(edited)).toContain('[Em]a já zpívám dál a\n')
  })

  it("keeps the next line's chords in place when spaces end the line before", () => {
    const [slide] = withSlideText(first(), slideText(first()).replace('krajem\n', 'krajem   \n'))
    const edited = fromEditable(SONG, [{ ...toEditable(SONG, 4)[0]!, slides: [slide!], dirty: true }])
    expect(cp(edited)).toContain('[G]Slunce [D]vychází nad krajem\n[Em]a já zpívám dál')
  })

  it('keeps chord-only lines and comments that are not projected', () => {
    const withRiff = song(`{title: X}
{start_of_verse: V1}
[G] [D]
{comment: pomalu}
[G]Ahoj světe
{end_of_verse}`)
    const sections = toEditable(withRiff, 4)
    const [slide] = withSlideText(sections[0]!.slides[0]!, 'Ahoj krásný světe')
    const edited = fromEditable(withRiff, [{ ...sections[0]!, slides: [slide!], dirty: true }])
    expect(cp(edited)).toContain('[G] [D]\n{comment: pomalu}\n[G]Ahoj krásný světe')
  })
})

describe('sections', () => {
  it('changes a verse into a chorus and keeps the arrangement pointing at it', () => {
    const arranged = { ...SONG, arrangement: ['V1', 'C', 'V1'] }
    const sections = changeSectionType(toEditable(arranged, 4), 0, 'chorus')
    const edited = fromEditable(arranged, sections)
    expect(edited.sections.map((s) => [s.id, s.type])).toEqual([
      ['C2', 'chorus'],
      ['C', 'chorus']
    ])
    expect(edited.arrangement).toEqual(['C2', 'C', 'C2'])
  })

  it('adds a section that is also projected when the song has its own order', () => {
    const arranged = { ...SONG, arrangement: ['V1', 'C'] }
    const sections = addSection(toEditable(arranged, 4), 'bridge')
    const [slide] = withSlideText(sections[2]!.slides[0]!, 'Most první řádek')
    sections[2] = { ...sections[2]!, slides: [slide!], dirty: true }
    const edited = fromEditable(arranged, sections)
    expect(edited.arrangement).toEqual(['V1', 'C', 'B'])
    expect(songToSlides(edited, { linesPerSlide: 4 }).at(-1)?.lines).toEqual(['Most první řádek'])
  })

  it('does not save a new section that is still empty', () => {
    const edited = fromEditable(SONG, addSection(toEditable(SONG, 4), 'bridge'))
    expect(edited.sections.map((s) => s.id)).toEqual(['V1', 'C'])
  })

  it('removes a section and its places in the arrangement', () => {
    const arranged = { ...SONG, arrangement: ['V1', 'C', 'V1'] }
    const edited = fromEditable(arranged, removeSection(toEditable(arranged, 4), 0))
    expect(edited.sections.map((s) => s.id)).toEqual(['C'])
    expect(edited.arrangement).toEqual(['C'])
  })

  it('writes slide breaks as empty lines once a section was edited', () => {
    const sections = toEditable(SONG, 4)
    sections[0] = { ...sections[0]!, dirty: true }
    const text = cp(fromEditable(SONG, sections))
    expect(text).toContain('[Em]a já zpívám dál\ntvé jméno chválím každý den\n\nty jsi můj Pán')
  })
})

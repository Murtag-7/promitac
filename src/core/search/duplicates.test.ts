import { parseChordPro } from '../chordpro/parse'
import type { Song } from '../chordpro/model'
import { findDuplicateGroups } from './duplicates'

const song = (id: string, title: string, lyrics: string): Song => ({
  ...parseChordPro(`{title: ${title}}\n{start_of_verse}\n${lyrics}\n{end_of_verse}`),
  id
})

const VERSE = 'Slunce vychází nad krajem\na já zpívám dál\ntvé jméno chválím každý den\nty jsi můj Pán a Král'

describe('findDuplicateGroups', () => {
  it('groups songs with the same title regardless of case and diacritics', () => {
    const groups = findDuplicateGroups([
      song('a', 'Žehnej, duše má', 'jedna dva tři čtyři pět'),
      song('b', 'zehnej duse ma', 'úplně jiný text písně zde'),
      song('c', 'Jiná píseň', 'něco dalšího úplně jiného')
    ])
    expect(groups).toHaveLength(1)
    expect(groups[0]!.songs.map((s) => s.id).sort()).toEqual(['a', 'b'])
    expect(groups[0]!.reason).toBe('title')
  })

  it('finds the same lyrics under a different title, also with chords or small changes', () => {
    const groups = findDuplicateGroups([
      song('a', 'Slunce', VERSE),
      song('b', 'Slunce vychází (verze 2)', `[G]${VERSE.replace('každý den', 'každý den!')}`),
      song('c', 'Něco jiného', 'Hospodine, ty jsi můj pastýř\nvedeš mě k vodám tichým\nnic mi nechybí')
    ])
    expect(groups).toHaveLength(1)
    expect(groups[0]!.songs.map((s) => s.id).sort()).toEqual(['a', 'b'])
    expect(groups[0]!.reason).toBe('lyrics')
    expect(groups[0]!.similarity).toBeGreaterThan(0.8)
  })

  it('finds a longer version that contains the shorter one', () => {
    const groups = findDuplicateGroups([
      song('short', 'Krátká', VERSE),
      song(
        'long',
        'Dlouhá',
        `${VERSE}\n\nDruhá sloka je tady navíc\na ještě jeden řádek k tomu\na další slova na konec`
      )
    ])
    expect(groups.map((g) => g.songs.map((s) => s.id).sort())).toEqual([['long', 'short']])
  })

  it('does not group songs that only share a common phrase', () => {
    const groups = findDuplicateGroups([
      song('a', 'První', 'Haleluja amen\nslunce svítí nad horami\nřeka teče do údolí\nptáci zpívají v lese'),
      song('b', 'Druhá', 'Haleluja amen\nnoc je tichá a temná\nhvězdy září nad městem\nvítr fouká přes pole')
    ])
    expect(groups).toEqual([])
  })

  it('merges chains into one group and lists the most complete version first', () => {
    const groups = findDuplicateGroups([
      song('x', 'A', VERSE),
      song('y', 'B', VERSE),
      song('z', 'a', 'krátký text')
    ])
    expect(groups).toHaveLength(1)
    expect(groups[0]!.songs.map((s) => s.id).sort()).toEqual(['x', 'y', 'z'])
  })
})

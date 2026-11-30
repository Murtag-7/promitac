import {
  extensionOf,
  looksLikePdf,
  mediaKindFromName,
  mimeFromName,
  needsConversion,
  validPageCount
} from './model'

const bytes = (s: string): Uint8Array => new TextEncoder().encode(s)

describe('media kinds', () => {
  it('reads the extension from names and paths in any case', () => {
    expect(extensionOf('Ohlášky.PPTX')).toBe('pptx')
    expect(extensionOf('C:\\Users\\Jiří\\Prezentace\\neděle.v2.odp')).toBe('odp')
    expect(extensionOf('/tmp/a.b/soubor')).toBe('')
    expect(extensionOf('.pdf')).toBe('')
  })

  it('classifies images, videos and presentations', () => {
    expect(mediaKindFromName('a.JPG')).toBe('image')
    expect(mediaKindFromName('a.mov')).toBe('video')
    for (const name of ['a.pdf', 'a.pptx', 'a.ppt', 'a.pps', 'a.ppsx', 'a.odp', 'a.key'])
      expect(mediaKindFromName(name)).toBe('presentation')
    expect(mediaKindFromName('a.docx')).toBeNull()
    expect(mediaKindFromName('pdf')).toBeNull()
  })

  it('converts everything except PDF', () => {
    expect(needsConversion('a.pdf')).toBe(false)
    expect(needsConversion('a.PPTX')).toBe(true)
    expect(needsConversion('a.key')).toBe(true)
    expect(needsConversion('a.png')).toBe(false)
  })

  it('knows the PDF mime type', () => {
    expect(mimeFromName('Ohlášky.pdf')).toBe('application/pdf')
    expect(mimeFromName('x.pptx')).toBe('application/octet-stream')
  })

  it('recognises PDF bytes, also after a short preamble', () => {
    expect(looksLikePdf(bytes('%PDF-1.7\n%âãÏÓ'))).toBe(true)
    expect(looksLikePdf(bytes(`${' '.repeat(100)}%PDF-1.4`))).toBe(true)
    expect(looksLikePdf(bytes('PK\u0003\u0004 pptx is a zip'))).toBe(false)
    expect(looksLikePdf(bytes('%PDF'))).toBe(false)
    expect(looksLikePdf(new Uint8Array())).toBe(false)
  })

  it('accepts only positive whole page counts', () => {
    expect(validPageCount(3)).toBe(3)
    expect(validPageCount(0)).toBeUndefined()
    expect(validPageCount(2.5)).toBeUndefined()
    expect(validPageCount('3')).toBeUndefined()
    expect(validPageCount(undefined)).toBeUndefined()
  })
})

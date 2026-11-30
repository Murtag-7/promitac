/**
 * Real conversion of tests/fixtures/media/oznameni.pptx (3 slides, made by
 * scripts/make-presentation-fixtures.mjs) with the LibreOffice installed on this machine.
 * Skipped when LibreOffice is not installed. The pages are counted with the pdf.js legacy build.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { findLibreOffice, nodeConverterSystem, PresentationConverter } from './presentationConverter'

const ROOT = resolve(import.meta.dirname, '../../..')
const soffice = await findLibreOffice(nodeConverterSystem())

describe.skipIf(!soffice)(`LibreOffice conversion (${soffice ?? 'not installed'})`, () => {
  it('converts a 3-slide PPTX to a 3-page PDF with the slide texts', { timeout: 150_000 }, async () => {
    const converter = new PresentationConverter()
    const result = await converter.convert(resolve(ROOT, 'tests/fixtures/media/oznameni.pptx'))
    try {
      expect(result.converter).toBe('libreoffice')
      const data = new Uint8Array(readFileSync(result.pdfPath))
      expect(new TextDecoder().decode(data.subarray(0, 5))).toBe('%PDF-')
      const task = getDocument({ data, useSystemFonts: false })
      const doc = await task.promise
      try {
        expect(doc.numPages).toBe(3)
        const texts: string[] = []
        for (let n = 1; n <= doc.numPages; n++) {
          const page = await doc.getPage(n)
          const { width, height } = page.getViewport({ scale: 1 })
          expect(width / height).toBeCloseTo(16 / 9, 1)
          const content = await page.getTextContent()
          texts.push(content.items.map((i) => ('str' in i ? i.str : '')).join(' '))
        }
        expect(texts[0]).toContain('Vítejte na bohoslužbě')
        expect(texts[1]).toContain('Oznámení')
        expect(texts[2]).toContain('Příští neděle')
      } finally {
        await task.destroy()
      }
    } finally {
      await result.cleanup()
    }
  })
})

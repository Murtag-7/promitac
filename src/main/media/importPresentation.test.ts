import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MediaRepo } from '../storage/mediaRepo'
import { TombstoneStore } from '../storage/tombstones'
import { importPresentation } from './importPresentation'
import type { ConvertedPdf } from './presentationConverter'

const PDF = '%PDF-1.4\n%%EOF\n'

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'promitac-pres-import-'))
  const repo = new MediaRepo(
    join(root, 'media'),
    join(root, 'media.json'),
    new TombstoneStore(join(root, 't.json'))
  )
  const converted: string[] = []
  const cleaned: string[] = []
  const convert = async (source: string): Promise<ConvertedPdf> => {
    converted.push(source)
    const out = join(root, `converted-${converted.length}.pdf`)
    writeFileSync(out, PDF)
    return { pdfPath: out, converter: 'libreoffice', cleanup: async () => void cleaned.push(out) }
  }
  const deps = { importPdf: (p: string, n: string) => repo.importPdf(p, n), convert, tmpDir: root }
  return { root, repo, deps, converted, cleaned }
}

describe('importPresentation', () => {
  it('stores a PDF from a path without converting it', async () => {
    const { root, deps, converted } = setup()
    const path = join(root, 'Ohlášky.pdf')
    writeFileSync(path, PDF)
    const item = await importPresentation({ name: 'Ohlášky.pdf', path }, deps)
    expect(item).toMatchObject({ name: 'Ohlášky', kind: 'presentation', mime: 'application/pdf' })
    expect(converted).toEqual([])
  })

  it('converts PowerPoint bytes through a temporary file and cleans everything up', async () => {
    const { root, deps, converted, cleaned, repo } = setup()
    const item = await importPresentation(
      { name: 'Kázání 1. 12.pptx', data: new TextEncoder().encode('PK pptx').buffer },
      deps
    )
    expect(item).toMatchObject({ name: 'Kázání 1. 12', kind: 'presentation' })
    expect(item.fileName.endsWith('.pdf')).toBe(true)
    expect(converted).toHaveLength(1)
    expect(converted[0]).toMatch(/promitac-upload-.*prezentace\.pptx$/)
    expect(existsSync(converted[0]!)).toBe(false)
    expect(cleaned).toHaveLength(1)
    expect(readdirSync(root).filter((n) => n.startsWith('promitac-upload-'))).toEqual([])
    expect((await repo.list()).map((m) => m.id)).toEqual([item.id])
  })

  it('cleans up the conversion even when the result is not a PDF', async () => {
    const { root, deps, cleaned } = setup()
    const path = join(root, 'a.odp')
    writeFileSync(path, 'odp')
    const bad = {
      ...deps,
      convert: async (): Promise<ConvertedPdf> => {
        const out = join(root, 'bad.pdf')
        writeFileSync(out, 'nope')
        return { pdfPath: out, converter: 'libreoffice', cleanup: async () => void cleaned.push(out) }
      }
    }
    await expect(importPresentation({ name: 'a.odp', path }, bad)).rejects.toThrow('presentation/invalid')
    expect(cleaned).toHaveLength(1)
  })

  it('passes converter errors through and rejects non-presentations', async () => {
    const { deps } = setup()
    const failing = {
      ...deps,
      convert: async (): Promise<ConvertedPdf> => {
        throw new Error('presentation/no-converter: a.key')
      }
    }
    await expect(importPresentation({ name: 'a.key', data: new Uint8Array([1]) }, failing)).rejects.toThrow(
      'presentation/no-converter'
    )
    await expect(importPresentation({ name: 'a.docx', data: new Uint8Array([1]) }, deps)).rejects.toThrow(
      'presentation/unsupported'
    )
    await expect(importPresentation({ name: 'a.pdf' }, deps)).rejects.toThrow('presentation/invalid')
  })
})

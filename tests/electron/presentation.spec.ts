import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { launchApp } from './helpers'

// 3 pages / slides 16:9 with blue, green, red backgrounds (scripts/make-presentation-fixtures.mjs).
const PAGE_COLORS: Array<[number, number, number]> = [
  [0x1d, 0x4e, 0xd8],
  [0x15, 0x80, 0x3d],
  [0xb9, 0x1c, 0x1c]
]

const hasLibreOffice = [
  '/usr/bin/soffice',
  '/usr/lib/libreoffice/program/soffice',
  '/opt/libreoffice/program/soffice',
  '/Applications/LibreOffice.app/Contents/MacOS/soffice',
  'C:\\Program Files\\LibreOffice\\program\\soffice.exe'
].some((p) => existsSync(p))

function windowedOutput(dir: string): void {
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'settings.json'),
    JSON.stringify({
      outputs: [{ id: 'main', name: 'Plátno', displayId: 'auto', enabled: true, windowed: true }],
      deviceName: 'E2E'
    })
  )
}

function outputWindow(app: ElectronApplication): Promise<Page> {
  return new Promise<Page>((resolvePage, reject) => {
    const find = (): Page | undefined => app.windows().find((w) => w.url().includes('output=main'))
    const existing = find()
    if (existing) return resolvePage(existing)
    const timer = setTimeout(() => reject(new Error('output window did not open')), 20_000)
    app.on('window', (w) => {
      if (w.url().includes('output=main')) {
        clearTimeout(timer)
        resolvePage(w)
      }
    })
  })
}

async function expectPage(root: Locator, n: number): Promise<void> {
  const canvas = root.locator(`canvas[data-presentation-page="${n}"]`).last()
  await expect(canvas).toHaveAttribute('data-state', 'ready', { timeout: 20_000 })
  const want = PAGE_COLORS[n - 1]!
  await expect
    .poll(async () => {
      const got = await canvas.evaluate((el) => {
        const d = (el as HTMLCanvasElement).getContext('2d')!.getImageData(80, 80, 1, 1).data
        return [d[0]!, d[1]!, d[2]!]
      })
      return got.every((v, i) => Math.abs(v - want[i]!) <= 12)
    })
    .toBe(true)
}

async function importAndProject(control: Page, file: string, output: Page, dataDir: string): Promise<void> {
  await control
    .getByRole('navigation', { name: 'Hlavní navigace' })
    .getByRole('button', { name: 'Média' })
    .click()
  await control.getByTestId('media-file-input').setInputFiles(resolve(file))
  const card = control
    .getByRole('list', { name: 'Knihovna médií' })
    .getByRole('listitem')
    .filter({ hasText: 'oznameni' })
  await expect(card).toContainText('Prezentace · 3 strany', { timeout: 60_000 })
  await expect(card.locator('img[data-presentation-thumb="1"]')).toBeVisible()
  // Stored as one PDF in the library, whatever was imported.
  const mediaDir = join(dataDir, 'library', 'media')
  expect(readdirSync(mediaDir)).toEqual([expect.stringMatching(/\.pdf$/)])

  await card.getByRole('button', { name: 'Možnosti: oznameni' }).click()
  await control.getByRole('menuitem', { name: 'Promítnout hned' }).click()
  const root = output.getByTestId('output-root')
  await expectPage(root, 1)
  await control.keyboard.press('ArrowRight')
  await expectPage(root, 2)
  await control.keyboard.press('ArrowRight')
  await expectPage(root, 3)
  await expectPage(control.getByRole('img', { name: 'Živě', exact: true }), 3)
}

test('a PDF is projected page by page in the real output window', async () => {
  const { app, dataDir } = await launchApp({}, windowedOutput)
  try {
    const control = await app.firstWindow()
    const output = await outputWindow(app)
    await importAndProject(control, 'tests/fixtures/media/oznameni.pdf', output, dataDir)
  } finally {
    await app.close()
  }
})

test('a PowerPoint file is converted with LibreOffice and projected', async () => {
  test.skip(!hasLibreOffice, 'LibreOffice is not installed')
  const { app, dataDir } = await launchApp({}, windowedOutput)
  try {
    const control = await app.firstWindow()
    const output = await outputWindow(app)
    await importAndProject(control, 'tests/fixtures/media/oznameni.pptx', output, dataDir)
  } finally {
    await app.close()
  }
})

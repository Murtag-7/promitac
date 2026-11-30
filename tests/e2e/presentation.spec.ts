/// <reference lib="dom" />
import { expect, test, type Locator, type Page } from '@playwright/test'
import { resolve } from 'node:path'

// 3 pages 16:9, background blue / green / red (scripts/make-presentation-fixtures.mjs).
const PDF = resolve(process.cwd(), 'tests/fixtures/media/oznameni.pdf')
const PPTX = resolve(process.cwd(), 'tests/fixtures/media/oznameni.pptx')
const PAGE_COLORS: Array<[number, number, number]> = [
  [0x1d, 0x4e, 0xd8],
  [0x15, 0x80, 0x3d],
  [0xb9, 0x1c, 0x1c]
]

const nav = (page: Page) => page.getByRole('navigation', { name: 'Hlavní navigace' })
const grid = (page: Page) => page.getByRole('list', { name: 'Knihovna médií' })
const card = (page: Page, name: string) => grid(page).getByRole('listitem').filter({ hasText: name })
const livePreview = (page: Page) => page.getByRole('img', { name: 'Živě', exact: true })

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => localStorage.clear())
  await page.reload()
  await expect(nav(page)).toBeVisible()
})

async function importPdf(page: Page): Promise<void> {
  await nav(page).getByRole('button', { name: 'Média', exact: true }).click()
  await page.getByTestId('media-file-input').setInputFiles(PDF)
  await expect(page.getByText('Prezentace „oznameni“ je připravená')).toBeVisible()
}

/** Colour of the page background near the top-left corner of a projected presentation page. */
async function pageColor(canvas: Locator): Promise<[number, number, number]> {
  return canvas.evaluate((el) => {
    const c = el as HTMLCanvasElement
    const d = c.getContext('2d')!.getImageData(80, 80, 1, 1).data
    return [d[0]!, d[1]!, d[2]!] as [number, number, number]
  })
}

async function expectPage(root: Locator, n: number): Promise<void> {
  // The newest layer is last (the theme's fade keeps the previous page for a moment).
  const canvas = root.locator(`canvas[data-presentation-page="${n}"]`).last()
  await expect(canvas).toHaveAttribute('data-state', 'ready')
  const want = PAGE_COLORS[n - 1]!
  await expect
    .poll(async () => {
      const got = await pageColor(canvas)
      return got.every((v, i) => Math.abs(v - want[i]!) <= 12)
    })
    .toBe(true)
}

test('a PDF becomes a presentation card with its first page and page count', async ({ page }) => {
  await importPdf(page)
  const pres = card(page, 'oznameni')
  await expect(pres).toContainText('Prezentace · 3 strany')
  const thumb = pres.locator('img[data-presentation-thumb="1"]')
  await expect(thumb).toBeVisible()
  await expect.poll(() => thumb.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)

  // A presentation is never offered as a logo or a background.
  await pres.getByRole('button', { name: 'Možnosti: oznameni' }).click()
  await expect(page.getByRole('menuitem', { name: 'Přidat do plánu' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Použít jako logo sboru' })).toHaveCount(0)
  await expect(page.getByRole('menuitem', { name: 'Použít jako pozadí na plátně' })).toHaveCount(0)
})

test('a PowerPoint file in the browser asks to save it as PDF', async ({ page }) => {
  await nav(page).getByRole('button', { name: 'Média', exact: true }).click()
  await page.getByTestId('media-file-input').setInputFiles(PPTX)
  await expect(page.getByText('Prezentaci „oznameni“ tady nejde převést')).toBeVisible()
  await expect(page.getByText(/Soubor → Uložit jako → PDF/)).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Zatím žádná média' })).toBeVisible()
})

test('plan → live: the presentation is projected page by page, then the plan goes on', async ({
  page,
  context
}) => {
  await importPdf(page)

  // Plan: Přidat → Médium → the presentation, then an announcement after it.
  await nav(page).getByRole('button', { name: 'Plán', exact: true }).click()
  await page.getByRole('button', { name: 'Nový plán' }).click()
  await page.getByRole('dialog').getByLabel('Název', { exact: true }).fill('Ohlášky')
  await page.getByRole('dialog').getByRole('button', { name: 'Nový plán' }).click()
  await page.getByRole('button', { name: 'Médium', exact: true }).click()
  await page.getByRole('button', { name: 'oznameni' }).click()
  await page.getByRole('button', { name: 'Text / oznámení' }).click()
  await page.getByLabel('Nadpis').fill('Po prezentaci')
  const items = page.getByTestId('plan-items').locator('li')
  await expect(items).toHaveCount(2)
  await expect(items.nth(0)).toContainText('Prezentace · 3 strany')

  // Its preview lists the pages.
  await items
    .nth(0)
    .getByRole('button', { name: /^1\s*oznameni/ })
    .click()
  const preview = page.getByRole('complementary', { name: 'Náhled slajdů' })
  await expect(preview.locator('[data-slide-index]')).toHaveCount(3)
  await expect(preview.locator('img[data-presentation-thumb="3"]')).toBeVisible()
  await expect(preview.getByRole('button', { name: 'Promítnout: Strana 2' })).toBeVisible()

  await page.getByRole('button', { name: 'Promítat tento plán' }).click()
  await page
    .getByRole('list', { name: 'Ohlášky' })
    .getByRole('button', { name: 'oznameni Prezentace · 3 strany' })
    .click()
  const tiles = page.locator('main [data-slide-index]')
  await expect(tiles).toHaveCount(3)
  await tiles.nth(0).click()
  await expect(tiles.nth(0)).toHaveAttribute('data-state', 'live')
  await expectPage(livePreview(page), 1)

  // The projector window (another renderer) shows the same page.
  const output = await context.newPage()
  await output.goto('/?output=main')
  const outputRoot = output.getByTestId('output-root')
  await expectPage(outputRoot, 1)

  await page.keyboard.press('ArrowRight')
  await expect(tiles.nth(1)).toHaveAttribute('data-state', 'live')
  await expectPage(livePreview(page), 2)
  await expectPage(outputRoot, 2)

  await page.keyboard.press('ArrowRight')
  await expectPage(livePreview(page), 3)
  await expectPage(outputRoot, 3)

  await page.keyboard.press('ArrowLeft')
  await expectPage(outputRoot, 2)
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await expect(page.getByTestId('live-pill')).toContainText('Po prezentaci')
  await expect(outputRoot.locator('canvas')).toHaveCount(0)
})

test('project now from the media card shows the first page', async ({ page }) => {
  await importPdf(page)
  await card(page, 'oznameni').getByRole('button', { name: 'Možnosti: oznameni' }).click()
  await page.getByRole('menuitem', { name: 'Promítnout hned' }).click()
  await expect(page.getByTestId('live-pill')).toContainText('oznameni')
  await expectPage(livePreview(page), 1)
  await expect(page.locator('main [data-slide-index]')).toHaveCount(3)
})

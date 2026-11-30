import { expect, test, type Page } from '@playwright/test'

const livePreview = (page: Page) => page.getByRole('img', { name: 'Živě', exact: true })

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => localStorage.clear())
  await page.reload()
  await expect(page.getByRole('navigation', { name: 'Hlavní navigace' })).toBeVisible()
})

test('clicking a slide puts it on screen, keys navigate and black out', async ({ page }) => {
  await page
    .getByRole('button', { name: /Světlo nad městem/ })
    .first()
    .click()
  await page.locator('[data-slide-index="0"]').click()
  await expect(livePreview(page)).toContainText('Nad střechami vychází den')
  await expect(page.getByTestId('live-pill')).toContainText('Světlo nad městem')
  await expect(page.locator('[data-slide-index="0"]')).toHaveAttribute('data-state', 'live')
  await expect(page.locator('[data-slide-index="1"]')).toHaveAttribute('data-state', 'next')

  await page.keyboard.press('ArrowRight')
  await expect(page.locator('[data-slide-index="1"]')).toHaveAttribute('data-state', 'live')
  await expect(livePreview(page)).toContainText('Ať každý pozná')

  await page.keyboard.press('b')
  await expect(livePreview(page)).toHaveAttribute('data-overlay', 'black')
  await page.keyboard.press('Escape')
  await expect(livePreview(page)).toHaveAttribute('data-overlay', 'none')

  await page.keyboard.press('r')
  await expect(livePreview(page)).toContainText('Jsi světlo nad městem')
  await page.keyboard.press('m')
  await expect(livePreview(page)).toContainText('svítí dál')
})

test('the output window receives the frame and never shows chords', async ({ page, context }) => {
  await page
    .getByRole('button', { name: /Světlo nad městem/ })
    .first()
    .click()
  await page.locator('[data-slide-index="2"]').click()
  const output = await context.newPage()
  await output.goto('/?output=main')
  const root = output.getByTestId('output-root')
  await expect(root).toContainText('Jsi světlo nad městem')
  const text = (await root.innerText()) ?? ''
  expect(text).not.toMatch(/\[|F#mi|\bDmi\b/)

  await page.keyboard.press('ArrowRight')
  await expect(root).toContainText('Kdo je unavený')
  await page.getByRole('button', { name: /Skrýt text/ }).click()
  await expect(output.locator('[data-overlay="clear"]')).toBeVisible()
  await expect(root).not.toContainText('Kdo je unavený')
})

test('next on the last slide continues with the next plan item', async ({ page }) => {
  await page
    .getByRole('button', { name: /Žehnej, duše má/ })
    .first()
    .click()
  const tiles = page.locator('[data-slide-index]')
  const count = await tiles.count()
  await tiles.nth(count - 1).click()
  await page.keyboard.press('ArrowRight')
  await expect(page.getByTestId('live-pill')).toContainText('Žalmy 23')
})

test('alert and countdown appear on the screen', async ({ page }) => {
  await page.getByLabel('Upozornění').fill('Rodiče dítěte č. 12, přijďte prosím')
  await page.getByRole('button', { name: 'Zobrazit', exact: true }).click()
  await expect(livePreview(page)).toContainText('Rodiče dítěte č. 12')
  await page.getByRole('button', { name: 'Skrýt upozornění' }).click()

  await page.getByLabel('Minut').fill('2')
  await page.getByRole('button', { name: 'Spustit odpočet' }).click()
  await expect(livePreview(page)).toContainText('Začínáme za')
  await expect(livePreview(page)).toContainText(/0[12]:[0-5]\d/)
  await page.getByRole('button', { name: 'Zastavit odpočet' }).click()
  await expect(livePreview(page)).not.toContainText('Začínáme za')
})

test('sending a slide ends the countdown', async ({ page }) => {
  await page.getByLabel('Minut').fill('1')
  await page.getByRole('button', { name: 'Spustit odpočet' }).click()
  await expect(livePreview(page)).toContainText('Začínáme za')
  await page
    .getByRole('button', { name: /Světlo nad městem/ })
    .first()
    .click()
  await page.locator('[data-slide-index="0"]').click()
  await expect(livePreview(page)).not.toContainText('Začínáme za')
  await expect(livePreview(page)).toContainText('Nad střechami vychází den')
})

test('the clicker keeps working while typing, Shift+arrows move between items', async ({ page }) => {
  await page
    .getByRole('button', { name: /Světlo nad městem/ })
    .first()
    .click()
  await page.locator('[data-slide-index="0"]').click()
  await page.getByLabel('Upozornění').click()
  await page.keyboard.type('b')
  await expect(page.getByLabel('Upozornění')).toHaveValue('b')
  // A letter typed into a field must not black out the screen …
  await expect(livePreview(page)).toHaveAttribute('data-overlay', 'none')
  // … but a clicker (PageDown) still advances the slide.
  await page.keyboard.press('PageDown')
  await expect(page.locator('[data-slide-index="1"]')).toHaveAttribute('data-state', 'live')
  await page.getByLabel('Upozornění').blur()
  await page.keyboard.press('Shift+ArrowDown')
  await expect(page.getByTestId('live-pill')).not.toContainText('Světlo nad městem')
})

test('a song can be edited right in Živě and the screen follows', async ({ page, context }) => {
  await page
    .getByRole('button', { name: /Světlo nad městem/ })
    .first()
    .click()
  await page.locator('[data-slide-index="0"]').click()
  const output = await context.newPage()
  await output.goto('/?output=main')
  const root = output.getByTestId('output-root')
  await expect(root).toContainText('Nad střechami vychází den')

  await page.getByRole('button', { name: 'Upravit píseň' }).click()
  const editor = page.getByTestId('live-song-editor')
  const slide = editor.getByRole('textbox', { name: 'Sloka 1, slajd 1' })
  await slide.click()
  await page.keyboard.press('ControlOrMeta+Home')
  await page.keyboard.type('Ráno ')
  // the projector shows the corrected text without leaving Živě
  await expect(root).toContainText('Ráno Nad střechami vychází den', { timeout: 5000 })
  await editor.getByRole('button', { name: 'Zvětšit písmo' }).click()
  await editor.getByRole('button', { name: 'Hotovo' }).click()
  await expect(page.locator('[data-slide-index="0"]')).toContainText('Ráno Nad střechami')

  // saved to the library as well
  await page
    .getByRole('navigation', { name: 'Hlavní navigace' })
    .getByRole('button', { name: 'Písně' })
    .click()
  await page
    .getByRole('list', { name: /^\d+ pís/ })
    .getByRole('button', { name: /Světlo nad městem/ })
    .click()
  await page.getByRole('radio', { name: 'Kód (ChordPro)' }).click()
  await expect(page.getByTestId('chordpro-editor')).toContainText('Ráno [A]Nad střechami')
  await expect(page.getByTestId('chordpro-editor')).toContainText('{x_text_scale: 1.1}')
})

test('keyboard shortcuts do not fire while typing in the live editor', async ({ page }) => {
  await page
    .getByRole('button', { name: /Světlo nad městem/ })
    .first()
    .click()
  await page.locator('[data-slide-index="0"]').click()
  await page.getByRole('button', { name: 'Upravit píseň' }).click()
  await page.getByTestId('live-song-editor').getByRole('textbox', { name: 'Sloka 1, slajd 1' }).click()
  await page.keyboard.type('b')
  await expect(livePreview(page)).toHaveAttribute('data-overlay', 'none')
})

test('a song that is not in the plan is found and added right from Živě', async ({ page }) => {
  await page.getByRole('button', { name: 'Přidat píseň mimo plán' }).click()
  await page.getByRole('textbox', { name: 'Vyberte píseň' }).fill('amazing grace')
  await page.keyboard.press('Enter')
  const cue = page.getByRole('list', { name: 'Nedělní bohoslužba' })
  await expect(cue.getByRole('button', { name: /^\d+ Amazing Grace/ })).toHaveAttribute(
    'aria-current',
    'true'
  )
  await page.locator('[data-slide-index="0"]').click()
  await expect(page.getByTestId('live-pill')).toContainText('Amazing Grace')
})

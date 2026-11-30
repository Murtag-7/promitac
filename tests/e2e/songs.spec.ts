import { expect, test, type Page } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => localStorage.clear())
  await page.reload()
  await page
    .getByRole('navigation', { name: 'Hlavní navigace' })
    .getByRole('button', { name: 'Písně' })
    .click()
})

const codeTab = (page: Page) => page.getByRole('radio', { name: 'Kód (ChordPro)' })

test('search ignores diacritics', async ({ page }) => {
  await page.getByRole('searchbox', { name: 'Hledat' }).fill('zehnej')
  const list = page.getByRole('list', { name: /píse/ })
  await expect(list.getByRole('button', { name: /Žehnej, duše má/ })).toBeVisible()
  await expect(list.getByRole('button')).toHaveCount(1)
})

test('search matches the exact words of a title or the lyrics, nothing merely similar', async ({ page }) => {
  const search = page.getByRole('searchbox', { name: 'Hledat' })
  const list = page.getByRole('list', { name: /píse/ })
  await search.fill('ať každý pozná')
  await expect(list.getByRole('button')).toHaveCount(1)
  await expect(list.getByRole('button', { name: /Světlo nad městem/ })).toBeVisible()
  // the same words in another order or with another ending are not the same text
  await search.fill('pozná každý')
  await expect(page.getByText(/Nic jsme nenašli/)).toBeVisible()
  await search.fill('světla nad městem')
  await expect(page.getByText(/Nic jsme nenašli/)).toBeVisible()
})

test('the slides editor edits text, size, colour and sections and saves them', async ({ page }) => {
  await page.getByRole('button', { name: /Ty jsi skála má/ }).click()
  await expect(page.getByRole('radio', { name: 'Snímky' })).toHaveAttribute('aria-checked', 'true')
  const first = page.getByRole('textbox', { name: 'Sloka 1, slajd 1' })
  await first.click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type('\nNový řádek na konci')
  await expect(page.getByTestId('song-slides')).toContainText('Nový řádek na konci')

  await page.getByRole('button', { name: 'Zvětšit písmo' }).click()
  await expect(page.getByTestId('text-scale')).toHaveText('110 %')
  await page.getByRole('radio', { name: 'Žlutá' }).click()

  await page.getByRole('combobox', { name: 'Typ sekce: Sloka 1' }).click()
  await page.getByRole('option', { name: 'Most' }).click()
  await expect(page.getByRole('textbox', { name: 'Most, slajd 1' })).toBeVisible()

  await expect(page.getByText('Uloženo')).toBeVisible({ timeout: 5000 })
  await codeTab(page).click()
  const code = page.getByTestId('chordpro-editor')
  await expect(code).toContainText('{x_text_scale: 1.1}')
  await expect(code).toContainText('{x_text_color: #ffd54f}')
  await expect(code).toContainText('Nový řádek na konci')
  await expect(code).toContainText('{start_of_bridge')
})

test('an empty line splits a slide, Enter twice at the end starts the next one', async ({ page }) => {
  await page.getByRole('button', { name: /Ty jsi skála má/ }).click()
  const slides = page.getByTestId('song-slides').locator('[data-slide-index]')
  const before = await slides.count()
  const first = page.getByRole('textbox', { name: 'Sloka 1, slajd 1' })
  await first.click()
  await page.keyboard.press('ControlOrMeta+Home')
  await page.keyboard.press('End')
  // Enter adds a line; an empty line becomes a slide break once the box is left
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('textbox', { name: 'Sloka 1, slajd 2' })).toHaveCount(0)
  await page.keyboard.press('Tab')
  await expect(page.getByRole('textbox', { name: 'Sloka 1, slajd 2' })).toBeVisible()
  await expect(slides).toHaveCount(before + 1)
  // Enter twice at the end of a slide starts the next one right away
  await page.getByRole('textbox', { name: 'Sloka 1, slajd 2' }).click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await page.keyboard.type('Úplně nový slajd')
  await expect(page.getByRole('textbox', { name: 'Sloka 1, slajd 3' })).toHaveValue('Úplně nový slajd')
})

test('duplicate songs are found and can be removed', async ({ page }) => {
  await page.getByRole('button', { name: 'Nová píseň' }).first().click()
  await page.getByLabel('Název', { exact: true }).fill('Ty jsi skála má')
  await page.getByLabel('Název', { exact: true }).blur()
  await expect(page.getByText('Uloženo')).toBeVisible({ timeout: 5000 })

  await page.getByRole('button', { name: 'Najít duplicity' }).click()
  const dialog = page.getByRole('dialog', { name: 'Duplicitní a podobné písně' })
  const group = dialog.getByTestId('duplicate-group')
  await expect(group).toHaveCount(1)
  await expect(group).toContainText('Stejný název')
  await expect(group.getByTestId('duplicate-song')).toHaveCount(2)
  // the most complete version is first, the empty copy second
  const copy = group.getByTestId('duplicate-song').nth(1)
  await copy.getByRole('button', { name: 'Smazat' }).click()
  await copy.getByRole('button', { name: 'Opravdu smazat' }).click()
  await expect(dialog.getByText('Žádné duplicity')).toBeVisible()
})

test('editing ChordPro updates the slide preview and survives a reload', async ({ page }) => {
  await page.getByRole('button', { name: /Ty jsi skála má/ }).click()
  await codeTab(page).click()
  const editor = page.getByTestId('chordpro-editor').locator('.cm-content')
  await editor.click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type('\n{start_of_bridge: B}\nNový most v písni\n{end_of_bridge}\n')
  await expect(page.getByTestId('song-slides')).toContainText('Nový most v písni')
  await expect(page.getByText('Uloženo')).toBeVisible({ timeout: 5000 })
  await page.reload()
  await page
    .getByRole('navigation', { name: 'Hlavní navigace' })
    .getByRole('button', { name: 'Písně' })
    .click()
  await page.getByRole('button', { name: /Ty jsi skála má/ }).click()
  await expect(page.getByRole('radio', { name: 'Kód (ChordPro)' })).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByTestId('song-slides')).toContainText('Nový most v písni')
})

test('arrangement chips add and remove sections', async ({ page }) => {
  await page.getByRole('button', { name: /Ty jsi skála má/ }).click()
  const arrangement = page.getByTestId('arrangement')
  await expect(arrangement.locator('li')).toHaveCount(2)
  await page.getByRole('button', { name: 'Refrén', exact: true }).last().click()
  await expect(arrangement.locator('li')).toHaveCount(3)
  await expect(page.getByTestId('song-slides').locator('[data-slide-index]')).toHaveCount(3)
  await arrangement.getByRole('button', { name: /Smazat Sloka 1/ }).click()
  await expect(arrangement.locator('li')).toHaveCount(2)
})

test('chords are kept in the file but never on the slides', async ({ page }) => {
  await page.getByRole('button', { name: /Ukázková píseň/ }).click()
  await codeTab(page).click()
  await expect(page.getByTestId('chordpro-editor')).toContainText('[G]Ráno')
  await expect(page.getByTestId('song-slides')).toContainText('Ráno když se probouzím')
  await expect(page.getByTestId('song-slides')).not.toContainText('[G]')
})

test('a new song can be created and projected', async ({ page }) => {
  await page.getByRole('button', { name: 'Nová píseň' }).first().click()
  await page.getByLabel('Název', { exact: true }).fill('Moje nová píseň')
  await codeTab(page).click()
  const editor = page.getByTestId('chordpro-editor').locator('.cm-content')
  await editor.click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type('\n[C]Ahoj světe, dnes je den\n')
  await page.getByRole('button', { name: 'Promítnout hned' }).click()
  await expect(page.getByTestId('live-pill')).toContainText('Moje nová píseň')
})

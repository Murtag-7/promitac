// Generates the presentation fixtures for the Media tests (invented texts, no copyrighted content):
//   tests/fixtures/media/oznameni.pdf    3 pages 16:9, one background colour per page (Playwright Chromium)
//   tests/fixtures/media/oznameni.pptx   3 slides with text on coloured backgrounds (python-pptx)
// Usage: node scripts/make-presentation-fixtures.mjs   (needs `pip install python-pptx` for the .pptx)
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(root, 'tests/fixtures/media')

/** Shared with the tests: page n has PAGES[n - 1].color as its background. */
export const PAGES = [
  { color: '#1d4ed8', title: 'Vítejte na bohoslužbě', text: 'Neděle 10:00 · modlitebna' },
  { color: '#15803d', title: 'Oznámení', text: 'Sbírka na opravu střechy pokračuje' },
  { color: '#b91c1c', title: 'Příští neděle', text: 'Společný oběd po bohoslužbě' }
]

async function makePdf() {
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    @page { size: 1280px 720px; margin: 0 }
    html, body { margin: 0 }
    body { -webkit-print-color-adjust: exact; print-color-adjust: exact; font-family: 'DejaVu Sans', sans-serif }
    section { width: 1280px; height: 720px; color: #fff; display: flex; flex-direction: column;
      justify-content: center; align-items: center; break-after: page; overflow: hidden }
    section:last-child { break-after: auto }
    h1 { font-size: 84px; margin: 0 0 24px } p { font-size: 40px; margin: 0 }
    .n { position: absolute; right: 40px; bottom: 30px; font-size: 28px; opacity: .8 }
    section { position: relative }
  </style></head><body>${PAGES.map(
    (p, i) =>
      `<section style="background:${p.color}"><h1>${p.title}</h1><p>${p.text}</p><span class="n">${i + 1}/${PAGES.length}</span></section>`
  ).join('')}</body></html>`
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    await page.setContent(html)
    const pdf = await page.pdf({ width: '1280px', height: '720px', printBackground: true })
    writeFileSync(join(outDir, 'oznameni.pdf'), pdf)
  } finally {
    await browser.close()
  }
}

function makePptx() {
  const script = `
import sys
from pptx import Presentation
from pptx.util import Inches, Pt
from pptx.dml.color import RGBColor
pages = ${JSON.stringify(PAGES)}
prs = Presentation()
prs.slide_width = Inches(13.333)
prs.slide_height = Inches(7.5)
for p in pages:
    slide = prs.slides.add_slide(prs.slide_layouts[6])
    fill = slide.background.fill
    fill.solid()
    fill.fore_color.rgb = RGBColor.from_string(p['color'][1:])
    box = slide.shapes.add_textbox(Inches(1), Inches(2.5), Inches(11.333), Inches(2.5))
    tf = box.text_frame
    tf.word_wrap = True
    tf.text = p['title']
    tf.paragraphs[0].runs[0].font.size = Pt(54)
    tf.paragraphs[0].runs[0].font.color.rgb = RGBColor(255, 255, 255)
    para = tf.add_paragraph()
    para.text = p['text']
    para.runs[0].font.size = Pt(28)
    para.runs[0].font.color.rgb = RGBColor(255, 255, 255)
prs.save(sys.argv[1])
`
  execFileSync('python3', ['-c', script, join(outDir, 'oznameni.pptx')], { stdio: 'inherit' })
}

mkdirSync(outDir, { recursive: true })
await makePdf()
makePptx()
console.log('[fixtures] tests/fixtures/media/oznameni.pdf + oznameni.pptx written')

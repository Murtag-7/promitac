import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import type * as PdfJsModule from 'pdfjs-dist'
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist'
import { CANVAS } from '@core/theme/model'

/**
 * Presentation pages rendered with pdf.js, in every renderer process that shows them (control
 * window, each output window). Pages for the projector are rendered at output resolution
 * (1920×1080, aspect kept) as ImageBitmaps so a page change is just one drawImage; thumbnails are
 * small JPEG object URLs. Both are cached (LRU) and rendered one at a time – the page on screen
 * first, then pre-rendered neighbours, then thumbnails – so the UI thread never gets a burst.
 */

type PdfJs = typeof PdfJsModule

let lib: Promise<PdfJs> | null = null
/** pdf.js is loaded on first use only – it is big and most services never show a presentation. */
function pdfjs(): Promise<PdfJs> {
  lib ??= import('pdfjs-dist').then((m) => {
    // Same worker / wasm / standard fonts as the import assistant (features/import/engines/pdf.ts).
    m.GlobalWorkerOptions.workerSrc = workerUrl
    return m
  })
  return lib
}

// ---- Documents ----

const MAX_DOCS = 4

interface DocEntry {
  promise: Promise<PDFDocumentProxy>
  destroy(): void
}

const docs = new Map<string, DocEntry>()

/** Load (or reuse) the PDF behind a media URL. The bytes are fetched first: works for app:// and blob:. */
export function loadPdf(url: string): Promise<PDFDocumentProxy> {
  const hit = docs.get(url)
  if (hit) {
    touch(docs, url, hit)
    return hit.promise
  }
  let task: PDFDocumentLoadingTask | null = null
  let destroyed = false
  const promise = (async () => {
    const m = await pdfjs()
    const res = await fetch(url)
    if (!res.ok) throw new Error(`Loading the PDF failed (${res.status})`)
    const data = new Uint8Array(await res.arrayBuffer())
    if (destroyed) throw new Error('PDF closed')
    task = m.getDocument({
      data,
      wasmUrl: new URL('pdfjs/wasm/', document.baseURI).href,
      standardFontDataUrl: new URL('pdfjs/standard_fonts/', document.baseURI).href
    })
    return task.promise
  })()
  const entry: DocEntry = {
    promise,
    destroy: () => {
      destroyed = true
      void task?.destroy().catch(() => undefined)
    }
  }
  docs.set(url, entry)
  promise.catch(() => {
    if (docs.get(url) === entry) docs.delete(url)
  })
  while (docs.size > MAX_DOCS) {
    const oldest = docs.keys().next().value as string
    docs.get(oldest)?.destroy()
    docs.delete(oldest)
  }
  return promise
}

/** Number of pages of the PDF behind a media URL. */
export async function countPages(url: string): Promise<number> {
  return (await loadPdf(url)).numPages
}

// ---- Render queue ----

/** 0 = on screen now, 1 = pre-render of a neighbour page, 2 = thumbnail. */
type Priority = 0 | 1 | 2

interface Job {
  priority: Priority
  seq: number
  run(): Promise<void>
}

const jobs: Job[] = []
let jobSeq = 0
let pumping = false

function enqueue<T>(priority: Priority, work: () => Promise<T>): { job: Job; promise: Promise<T> } {
  let job!: Job
  const promise = new Promise<T>((resolve, reject) => {
    job = { priority, seq: jobSeq++, run: () => work().then(resolve, reject) }
  })
  jobs.push(job)
  void pump()
  return { job, promise }
}

async function pump(): Promise<void> {
  if (pumping) return
  pumping = true
  try {
    while (jobs.length > 0) {
      jobs.sort((a, b) => a.priority - b.priority || a.seq - b.seq)
      await jobs.shift()!.run()
      // Let input and painting through between two pages.
      await new Promise((r) => setTimeout(r, 0))
    }
  } finally {
    pumping = false
  }
}

/** Render one page into a canvas of at most maxW×maxH (aspect kept). */
async function renderCanvas(
  url: string,
  pageNo: number,
  maxW: number,
  maxH: number
): Promise<HTMLCanvasElement> {
  const doc = await loadPdf(url)
  if (pageNo < 1 || pageNo > doc.numPages) throw new Error(`Page ${pageNo} of ${doc.numPages} does not exist`)
  const page = await doc.getPage(pageNo)
  try {
    const base = page.getViewport({ scale: 1 })
    const viewport = page.getViewport({ scale: Math.min(maxW / base.width, maxH / base.height) })
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(viewport.width))
    canvas.height = Math.max(1, Math.round(viewport.height))
    const ctx = canvas.getContext('2d', { alpha: false })
    if (!ctx) throw new Error('Canvas 2D context is not available')
    await page.render({ canvas, canvasContext: ctx, viewport }).promise
    return canvas
  } finally {
    page.cleanup()
  }
}

// ---- Full-size pages (projector) ----

interface BitmapEntry {
  promise: Promise<ImageBitmap>
  bitmap: ImageBitmap | null
  job: Job | null
}

/** ~8 MB each at 1920×1080 – enough for the page on screen, its neighbours and the next preview. */
const MAX_BITMAPS = 10
const bitmaps = new Map<string, BitmapEntry>()

const pageKey = (url: string, page: number): string => `${page}@${url}`

function touch<V>(map: Map<string, V>, key: string, value: V): void {
  map.delete(key)
  map.set(key, value)
}

function evictBitmaps(): void {
  for (const [key, entry] of bitmaps) {
    if (bitmaps.size <= MAX_BITMAPS) break
    if (!entry.bitmap) continue
    bitmaps.delete(key)
    entry.bitmap.close()
  }
}

/** The page bitmap when it is already rendered (synchronous, for an instant page change). */
export function peekPage(url: string, page: number): ImageBitmap | null {
  const entry = bitmaps.get(pageKey(url, page))
  if (!entry?.bitmap) return null
  touch(bitmaps, pageKey(url, page), entry)
  return entry.bitmap
}

/** The page rendered to fit the 1920×1080 output (aspect kept, no bars – see drawPage). */
export function renderPage(url: string, page: number, priority: 0 | 1 = 0): Promise<ImageBitmap> {
  const key = pageKey(url, page)
  const hit = bitmaps.get(key)
  if (hit) {
    // Asked for on screen while it is still waiting as a pre-render: move it to the front.
    if (hit.job && priority < hit.job.priority) hit.job.priority = priority
    touch(bitmaps, key, hit)
    return hit.promise
  }
  const entry: BitmapEntry = { promise: Promise.resolve(null as never), bitmap: null, job: null }
  const { job, promise } = enqueue(priority, async () => {
    entry.job = null
    const canvas = await renderCanvas(url, page, CANVAS.width, CANVAS.height)
    return createImageBitmap(canvas)
  })
  entry.job = job
  entry.promise = promise.then((bitmap) => {
    entry.bitmap = bitmap
    evictBitmaps()
    return bitmap
  })
  entry.promise.catch(() => {
    if (bitmaps.get(key) === entry) bitmaps.delete(key)
  })
  bitmaps.set(key, entry)
  return entry.promise
}

/** Pre-render the pages around `page` so the clicker's next/previous is instant. */
export function prefetchAround(url: string, page: number): void {
  void loadPdf(url)
    .then((doc) => {
      for (const n of [page + 1, page - 1])
        if (n >= 1 && n <= doc.numPages) void renderPage(url, n, 1).catch(() => undefined)
    })
    .catch(() => undefined)
}

/** Draw a page bitmap centred on a black canvas (contain, black bars). False when it cannot be drawn. */
export function drawPage(canvas: HTMLCanvasElement, bitmap: ImageBitmap): boolean {
  const ctx = canvas.getContext('2d', { alpha: false })
  if (!ctx) return false
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  const scale = Math.min(canvas.width / bitmap.width, canvas.height / bitmap.height)
  const w = Math.round(bitmap.width * scale)
  const h = Math.round(bitmap.height * scale)
  try {
    ctx.drawImage(bitmap, Math.round((canvas.width - w) / 2), Math.round((canvas.height - h) / 2), w, h)
    return true
  } catch {
    // The bitmap was evicted and closed in the meantime.
    return false
  }
}

// ---- Thumbnails ----

const THUMB = { width: 480, height: 270 }
const MAX_THUMBS = 300
const thumbs = new Map<string, Promise<string>>()
const thumbUrls = new Map<string, string>()

/** Object URL of a small JPEG of the page, when it is already rendered. */
export function peekThumbnail(url: string, page: number): string | null {
  return thumbUrls.get(pageKey(url, page)) ?? null
}

export function renderThumbnail(url: string, page: number): Promise<string> {
  const key = pageKey(url, page)
  const hit = thumbs.get(key)
  if (hit) {
    touch(thumbs, key, hit)
    return hit
  }
  const { promise } = enqueue(2, async () => {
    const canvas = await renderCanvas(url, page, THUMB.width, THUMB.height)
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Thumbnail encoding failed'))),
        'image/jpeg',
        0.85
      )
    )
    const objectUrl = URL.createObjectURL(blob)
    thumbUrls.set(key, objectUrl)
    return objectUrl
  })
  thumbs.set(key, promise)
  promise.catch(() => {
    if (thumbs.get(key) === promise) thumbs.delete(key)
  })
  while (thumbs.size > MAX_THUMBS) {
    const oldest = thumbs.keys().next().value as string
    thumbs.delete(oldest)
    const objectUrl = thumbUrls.get(oldest)
    thumbUrls.delete(oldest)
    if (objectUrl) URL.revokeObjectURL(objectUrl)
  }
  return promise
}

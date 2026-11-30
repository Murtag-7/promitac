import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { CANVAS } from '@core/theme/model'
import { cn } from '@/lib/cn'
import { drawPage, peekPage, peekThumbnail, prefetchAround, renderPage, renderThumbnail } from './pdfPages'

/**
 * One presentation page on the 1920×1080 projection stage (contain, black bars). A pre-rendered
 * page is drawn before the browser paints, so the clicker's next page appears without a gap.
 * `data-state` is loading | ready | error (used by the tests).
 */
export function PresentationPage({ url, page }: { url: string; page: number }) {
  const ref = useRef<HTMLCanvasElement>(null)

  useLayoutEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    let alive = true
    const show = (bitmap: ImageBitmap): boolean => {
      if (!alive || !drawPage(canvas, bitmap)) return false
      canvas.dataset.state = 'ready'
      return true
    }
    const load = (): void => {
      renderPage(url, page, 0).then(
        (bitmap) => {
          // Evicted between render and draw (rare) → render once more.
          if (alive && !show(bitmap)) void renderPage(url, page, 0).then(show, () => undefined)
        },
        (err: unknown) => {
          if (!alive) return
          console.warn('[presentation] page render failed', page, err)
          canvas.dataset.state = 'error'
        }
      )
    }
    const ready = peekPage(url, page)
    if (!ready || !show(ready)) {
      canvas.dataset.state = 'loading'
      load()
    }
    prefetchAround(url, page)
    return () => {
      alive = false
    }
  }, [url, page])

  return (
    <canvas
      ref={ref}
      width={CANVAS.width}
      height={CANVAS.height}
      data-presentation-page={page}
      className="block h-full w-full"
    />
  )
}

/** Small picture of a presentation page (media card, slide tiles, pickers). */
export function PresentationThumb({
  url,
  page,
  className,
  onError
}: {
  url: string
  page: number
  className?: string
  onError?: () => void
}) {
  const key = `${page}@${url}`
  const [state, setState] = useState<{ key: string; src: string | null; failed: boolean }>(() => ({
    key,
    src: url ? peekThumbnail(url, page) : null,
    failed: false
  }))
  const current =
    state.key === key ? state : { key, src: url ? peekThumbnail(url, page) : null, failed: false }
  const errorRef = useRef(onError)
  errorRef.current = onError

  useEffect(() => {
    if (!url || peekThumbnail(url, page)) return
    let alive = true
    renderThumbnail(url, page).then(
      (src) => alive && setState({ key: `${page}@${url}`, src, failed: false }),
      (err: unknown) => {
        if (!alive) return
        console.warn('[presentation] thumbnail failed', page, err)
        setState({ key: `${page}@${url}`, src: null, failed: true })
        errorRef.current?.()
      }
    )
    return () => {
      alive = false
    }
  }, [url, page])

  if (current.src) {
    return (
      <img
        src={current.src}
        alt=""
        draggable={false}
        data-presentation-thumb={page}
        className={cn('h-full w-full object-contain', className)}
      />
    )
  }
  return (
    <div
      aria-hidden
      data-presentation-thumb-state={current.failed ? 'error' : 'loading'}
      className={cn('h-full w-full', !current.failed && 'animate-pulse bg-white/[0.06]', className)}
    />
  )
}

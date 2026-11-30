import type { MediaKind } from '../media/model'
import type { Slide } from '../slides/model'
import type { Theme, ThemeBackground } from '../theme/model'
import type { TextStyle } from '../theme/textStyle'

export type Overlay = 'none' | 'black' | 'clear' | 'logo'

/** Everything an output window needs to render – sent from the control window via main. */
export interface OutputFrame {
  /** Monotonic counter so outputs can drop stale frames. */
  seq: number
  slide: Slide | null
  theme: Theme
  overlay: Overlay
  logoMediaId?: string
  backgroundOverride?: ThemeBackground
  alert: { text: string } | null
  timer: { endsAt: number; label: string } | null
  /** Test pattern for output identification. */
  identify?: { label: string } | null
  /** The live song's own text size / colour, applied on top of the theme. */
  textStyle?: TextStyle
  /** URLs of every media item the frame references (slide, backgrounds, logo). */
  media: Record<string, { url: string; kind: MediaKind }>
}

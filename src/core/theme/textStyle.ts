import type { Theme } from './model'

/** Per-song text adjustments on top of the theme (from `Song.textScale` / `Song.textColor`). */
export interface TextStyle {
  /** 1 = the theme's size; 1.2 = 20 % larger. */
  scale?: number
  /** #rrggbb */
  color?: string
}

/** The theme with a song's own text size and colour applied (unchanged when there are none). */
export function applyTextStyle(theme: Theme, style: TextStyle | undefined): Theme {
  const scale = style?.scale ?? 1
  if (scale === 1 && !style?.color) return theme
  return {
    ...theme,
    text: {
      ...theme.text,
      color: style?.color ?? theme.text.color,
      maxSize: Math.round(theme.text.maxSize * scale),
      minSize: Math.round(theme.text.minSize * scale)
    }
  }
}

import { BUILT_IN_THEMES } from './defaults'
import { applyTextStyle } from './textStyle'

const theme = BUILT_IN_THEMES[0]!

describe('applyTextStyle', () => {
  it('returns the theme itself when the song has no own style', () => {
    expect(applyTextStyle(theme, undefined)).toBe(theme)
    expect(applyTextStyle(theme, { scale: 1 })).toBe(theme)
  })

  it('scales the size limits and replaces the colour', () => {
    const t = applyTextStyle(theme, { scale: 1.5, color: '#ffd54f' })
    expect(t.text.maxSize).toBe(Math.round(theme.text.maxSize * 1.5))
    expect(t.text.minSize).toBe(Math.round(theme.text.minSize * 1.5))
    expect(t.text.color).toBe('#ffd54f')
    expect(t.background).toBe(theme.background)
  })
})

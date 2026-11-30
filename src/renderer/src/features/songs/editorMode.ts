import { useState } from 'react'

export type EditorMode = 'slides' | 'code'

const KEY = 'promitac.songEditorMode'

/** Slides (presentation-like) by default; whoever prefers the ChordPro code keeps it. */
export function useEditorMode(): [EditorMode, (mode: EditorMode) => void] {
  const [mode, setMode] = useState<EditorMode>(() => {
    try {
      return localStorage.getItem(KEY) === 'code' ? 'code' : 'slides'
    } catch {
      return 'slides'
    }
  })
  const set = (next: EditorMode): void => {
    setMode(next)
    try {
      localStorage.setItem(KEY, next)
    } catch {
      // storage unavailable – the choice just is not remembered
    }
  }
  return [mode, set]
}

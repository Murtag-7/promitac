import { PresentationError, presentationErrorCode, presentationSlides } from './presentation'

describe('presentationSlides', () => {
  it('makes one media slide per page', () => {
    expect(presentationSlides('m1', 3)).toEqual([
      { id: 'page#1', kind: 'media', lines: [], mediaId: 'm1', page: 1 },
      { id: 'page#2', kind: 'media', lines: [], mediaId: 'm1', page: 2 },
      { id: 'page#3', kind: 'media', lines: [], mediaId: 'm1', page: 3 }
    ])
  })

  it('falls back to the first page while the page count is unknown', () => {
    expect(presentationSlides('m1', undefined)).toEqual([
      { id: 'page#1', kind: 'media', lines: [], mediaId: 'm1', page: 1 }
    ])
    expect(presentationSlides('m1', 0)).toHaveLength(1)
  })
})

describe('presentation errors', () => {
  it('carries the code in the message so it survives IPC', () => {
    const err = new PresentationError('no-converter', 'nothing installed')
    expect(err.message).toBe('presentation/no-converter: nothing installed')
    expect(presentationErrorCode(err)).toBe('no-converter')
    const wrapped = new Error(
      "Error invoking remote method 'media:import-presentation': Error: presentation/timeout: soffice"
    )
    expect(presentationErrorCode(wrapped)).toBe('timeout')
    expect(presentationErrorCode(new PresentationError('invalid'))).toBe('invalid')
  })

  it('ignores unrelated errors and unknown codes', () => {
    expect(presentationErrorCode(new Error('EACCES'))).toBeNull()
    expect(presentationErrorCode(new Error('presentation/whatever'))).toBeNull()
    expect(presentationErrorCode(null)).toBeNull()
  })
})

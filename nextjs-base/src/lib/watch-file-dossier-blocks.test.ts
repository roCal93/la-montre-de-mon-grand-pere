import { describe, expect, it } from 'vitest'
import { resolveWatchFileVideoSource } from './watch-file-dossier-blocks'

describe('resolveWatchFileVideoSource', () => {
  it('returns null without a url', () => {
    expect(resolveWatchFileVideoSource(undefined)).toBeNull()
    expect(resolveWatchFileVideoSource(null, 'video/mp4')).toBeNull()
  })

  it('adds q_auto/f_auto to Cloudinary video URLs and lets the browser sniff the type', () => {
    expect(
      resolveWatchFileVideoSource(
        'https://res.cloudinary.com/demo/video/upload/v1700000000/folder/IMG_0189.MOV',
        'video/quicktime'
      )
    ).toEqual({
      src: 'https://res.cloudinary.com/demo/video/upload/q_auto/f_auto/v1700000000/folder/IMG_0189.MOV',
    })
  })

  it('does not duplicate f_auto on already transformed Cloudinary URLs', () => {
    const url =
      'https://res.cloudinary.com/demo/video/upload/q_auto/f_auto/v1/clip.mp4'

    expect(resolveWatchFileVideoSource(url, 'video/mp4')).toEqual({ src: url })
  })

  it('omits the quicktime MIME type for self-hosted .mov files', () => {
    expect(
      resolveWatchFileVideoSource(
        'http://localhost:1337/uploads/IMG_0189.MOV',
        'video/quicktime'
      )
    ).toEqual({ src: 'http://localhost:1337/uploads/IMG_0189.MOV' })
  })

  it('keeps the declared MIME type for self-hosted mp4/webm files', () => {
    expect(
      resolveWatchFileVideoSource(
        'http://localhost:1337/uploads/clip.mp4',
        'video/mp4'
      )
    ).toEqual({ src: 'http://localhost:1337/uploads/clip.mp4', type: 'video/mp4' })

    expect(
      resolveWatchFileVideoSource('http://localhost:1337/uploads/clip.webm?x=1')
    ).toEqual({
      src: 'http://localhost:1337/uploads/clip.webm?x=1',
      type: 'video/webm',
    })
  })
})

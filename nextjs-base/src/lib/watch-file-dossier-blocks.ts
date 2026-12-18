import type { StrapiBlock } from '@/types/strapi'

export interface WatchFileBlockMedia {
  url: string
  mime?: string
  alternativeText?: string | null
  caption?: string | null
  width?: number
  height?: number
}

interface BaseWatchFileDossierBlock {
  __component: string
  id?: number
  title?: string | null
}

export interface WatchFileRichTextDossierBlock extends BaseWatchFileDossierBlock {
  __component: 'watch-file.rich-text-block'
  content: StrapiBlock[]
}

export interface WatchFileHistoricalContextDossierBlock extends BaseWatchFileDossierBlock {
  __component: 'watch-file.historical-context-block'
  period?: string | null
  content: StrapiBlock[]
}

export interface WatchFileImageDossierBlock extends BaseWatchFileDossierBlock {
  __component: 'watch-file.image-block'
  image: WatchFileBlockMedia | null
}

export interface WatchFileTextImageDossierBlock extends BaseWatchFileDossierBlock {
  __component: 'watch-file.text-image-block'
  content: StrapiBlock[]
  images?: WatchFileBlockMedia[] | null
  imagePosition?: 'left' | 'right' | null
}

export interface WatchFileBeforeAfterDossierBlock extends BaseWatchFileDossierBlock {
  __component: 'watch-file.before-after-block'
  content?: StrapiBlock[] | null
  pairs: Array<{
    id?: number
    label?: string | null
    beforeImage: WatchFileBlockMedia | null
    afterImage: WatchFileBlockMedia | null
  }>
}

export interface WatchFileVideoDossierBlock extends BaseWatchFileDossierBlock {
  __component: 'watch-file.video-block'
  content?: StrapiBlock[] | null
  video: WatchFileBlockMedia | null
}

export interface WatchFileAudioDossierBlock extends BaseWatchFileDossierBlock {
  __component: 'watch-file.audio-block'
  content?: StrapiBlock[] | null
  audio: WatchFileBlockMedia | null
}

export type WatchFileDossierBlock =
  | WatchFileRichTextDossierBlock
  | WatchFileHistoricalContextDossierBlock
  | WatchFileImageDossierBlock
  | WatchFileTextImageDossierBlock
  | WatchFileBeforeAfterDossierBlock
  | WatchFileVideoDossierBlock
  | WatchFileAudioDossierBlock

export function getWatchFileDossierBlockKey(
  block: WatchFileDossierBlock,
  index: number
) {
  return `${block.__component}-${block.id ?? index}`
}

export function getWatchFileDossierBlockAnchor(
  block: WatchFileDossierBlock,
  index: number
) {
  return `dossier-${getWatchFileDossierBlockKey(block, index)
    .replace(/[^a-z0-9-]/gi, '-')
    .toLowerCase()}`
}

export function appendWatchFileDossierBlocksPopulate(params: URLSearchParams) {
  // Use [on] syntax only — mixing populate[dossierBlocks]=true with [on] keys
  // causes a qs parse conflict that mangles the result into a broken object.
  params.set(
    'populate[dossierBlocks][on][watch-file.rich-text-block][populate]',
    '*'
  )
  params.set(
    'populate[dossierBlocks][on][watch-file.historical-context-block][populate]',
    '*'
  )
  params.set(
    'populate[dossierBlocks][on][watch-file.image-block][populate][image]',
    'true'
  )
  params.set(
    'populate[dossierBlocks][on][watch-file.text-image-block][populate][images]',
    'true'
  )
  params.set(
    'populate[dossierBlocks][on][watch-file.before-after-block][populate][pairs][populate][beforeImage]',
    'true'
  )
  params.set(
    'populate[dossierBlocks][on][watch-file.before-after-block][populate][pairs][populate][afterImage]',
    'true'
  )
  params.set(
    'populate[dossierBlocks][on][watch-file.video-block][populate][video]',
    'true'
  )
  params.set(
    'populate[dossierBlocks][on][watch-file.audio-block][populate][audio]',
    'true'
  )
}

export interface WatchFileVideoSource {
  src: string
  type?: string
}

const CLOUDINARY_VIDEO_UPLOAD_PATTERN =
  /^(https:\/\/res\.cloudinary\.com\/[^/]+\/video\/upload\/)(.*)$/i

function inferVideoMimeType(url: string, mime?: string | null) {
  const normalizedMime = typeof mime === 'string' ? mime.trim() : ''

  // QuickTime (.mov) is rejected upfront by Chromium/Firefox when declared,
  // even when the container holds H.264 they can decode. Let the browser sniff.
  if (normalizedMime && normalizedMime !== 'video/quicktime') {
    return normalizedMime
  }

  const pathname = url.split('?')[0]?.toLowerCase() ?? ''

  if (pathname.endsWith('.mp4') || pathname.endsWith('.m4v')) {
    return 'video/mp4'
  }
  if (pathname.endsWith('.webm')) return 'video/webm'
  if (pathname.endsWith('.ogv') || pathname.endsWith('.ogg')) {
    return 'video/ogg'
  }

  return undefined
}

/**
 * Resolves the `<source>` to use for a dossier video.
 *
 * Cloudinary-hosted videos get `q_auto/f_auto` so that formats browsers cannot
 * decode natively (e.g. iPhone HEVC .mov) are transcoded on the fly. For other
 * hosts the original URL is returned with a best-effort MIME type.
 */
export function resolveWatchFileVideoSource(
  url?: string | null,
  mime?: string | null
): WatchFileVideoSource | null {
  if (!url) return null

  const cloudinaryMatch = url.match(CLOUDINARY_VIDEO_UPLOAD_PATTERN)
  if (cloudinaryMatch) {
    const [, base, rest] = cloudinaryMatch
    const hasAutoFormat = /(^|\/|,)f_auto(\/|,|$)/.test(rest)

    return {
      src: hasAutoFormat ? url : `${base}q_auto/f_auto/${rest}`,
    }
  }

  return { src: url, type: inferVideoMimeType(url, mime) }
}

function extractNodeText(node: Record<string, unknown> | undefined): string {
  if (!node) return ''

  const directText = typeof node.text === 'string' ? node.text : ''
  const children = Array.isArray(node.children)
    ? node.children
        .map((child) =>
          extractNodeText(child as Record<string, unknown> | undefined)
        )
        .join('')
    : ''

  return `${directText}${children}`
}

export function extractPlainTextFromStrapiBlocks(
  blocks?: StrapiBlock[] | null
) {
  if (!blocks?.length) return ''

  return blocks
    .map((block) =>
      extractNodeText(block as unknown as Record<string, unknown>)
    )
    .map((text) => text.replace(/\s+/g, ' ').trim())
    .filter((text) => text.length > 0)
    .join('\n\n')
}

export function filterRenderableWatchFileDossierBlocks(
  blocks?: WatchFileDossierBlock[] | null
) {
  return (blocks ?? []).filter((block) => {
    const hasTitle =
      typeof block.title === 'string' && block.title.trim().length > 0

    if (block.__component === 'watch-file.rich-text-block') {
      return (
        hasTitle || extractPlainTextFromStrapiBlocks(block.content).length > 0
      )
    }

    if (block.__component === 'watch-file.historical-context-block') {
      return (
        hasTitle || extractPlainTextFromStrapiBlocks(block.content).length > 0
      )
    }

    if (block.__component === 'watch-file.image-block') {
      return hasTitle || Boolean(block.image?.url)
    }

    if (block.__component === 'watch-file.text-image-block') {
      return (
        hasTitle ||
        extractPlainTextFromStrapiBlocks(block.content).length > 0 ||
        Boolean(block.images?.some((image) => Boolean(image?.url)))
      )
    }

    if (block.__component === 'watch-file.before-after-block') {
      return (
        hasTitle ||
        extractPlainTextFromStrapiBlocks(block.content).length > 0 ||
        Boolean(
          block.pairs?.some((p) => p.beforeImage?.url && p.afterImage?.url)
        )
      )
    }

    if (block.__component === 'watch-file.video-block') {
      return (
        hasTitle ||
        extractPlainTextFromStrapiBlocks(block.content).length > 0 ||
        Boolean(block.video?.url)
      )
    }

    if (block.__component === 'watch-file.audio-block') {
      return (
        hasTitle ||
        extractPlainTextFromStrapiBlocks(block.content).length > 0 ||
        Boolean(block.audio?.url)
      )
    }

    return false
  })
}

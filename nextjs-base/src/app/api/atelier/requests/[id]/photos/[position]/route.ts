import { NextResponse } from 'next/server'
import { getStrapiSessionJwt } from '@/lib/strapi-session-cookie'
import { getStrapiUserFromJwt } from '@/lib/strapi-login'
import { isAtelierPreviewEnabled, isAtelierProfessionalPreview, isAtelierTestAccount } from '@/lib/atelier/preview'
import { isDocumentId } from '@/lib/atelier/request'
import { MAX_STORED_PHOTO_BYTES } from '@/lib/atelier/photos'

const headers = {
  'Cache-Control': 'private, no-store, max-age=0',
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Resource-Policy': 'same-origin',
}
function denied(status: number) {
  return NextResponse.json({ error: 'Photo indisponible' }, { status, headers })
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string; position: string }> }) {
  const { id, position } = await params
  if (!isAtelierPreviewEnabled(process.env) || !isDocumentId(id) || !/^[0-7]$/.test(position)) return denied(404)
  try {
    const jwt = await getStrapiSessionJwt()
    if (!jwt) return denied(401)
    const user = await getStrapiUserFromJwt(jwt)
    if (!user) return denied(401)
    if (!isAtelierTestAccount(user.email) && !isAtelierProfessionalPreview(process.env, user.email)) return denied(404)
    // The upstream checks current role, request ownership and the photo relation.
    const response = await fetch(`${process.env.NEXT_PUBLIC_STRAPI_URL}/api/atelier/requests/${id}/photos/${position}`, {
      headers: { Authorization: `Bearer ${jwt}` }, redirect: 'error', cache: 'no-store',
    })
    if (!response.ok) return denied([401, 403, 404].includes(response.status) ? response.status : 502)
    if (response.headers.get('content-type')?.split(';')[0] !== 'image/jpeg') return denied(502)
    const bytes = await response.arrayBuffer()
    if (bytes.byteLength < 4 || bytes.byteLength > MAX_STORED_PHOTO_BYTES) return denied(502)
    return new NextResponse(bytes, {
      headers: { ...headers, 'Content-Type': 'image/jpeg', 'Content-Disposition': `inline; filename="montre-${Number(position) + 1}.jpg"` },
    })
  } catch {
    return denied(502)
  }
}

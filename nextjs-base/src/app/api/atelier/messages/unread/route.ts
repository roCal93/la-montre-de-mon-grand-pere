import { NextResponse } from 'next/server'
import { getCurrentStrapiUser } from '@/lib/strapi-session-cookie'
import { strapiAuthFetch } from '@/lib/strapi-auth-client'
import { isAtelierPreviewEnabled, isAtelierProfessionalPreview, isAtelierTestAccount } from '@/lib/atelier/preview'
import type { UnreadSummary } from '@/lib/atelier/thread'

export async function GET() {
  const headers = { 'Cache-Control': 'private, no-store' }
  const error = (status: number) => NextResponse.json({ error: 'Compteurs momentanément indisponibles' }, { status, headers })
  if (!isAtelierPreviewEnabled(process.env)) return error(404)
  const user = await getCurrentStrapiUser()
  if (!user) return error(401)
  if (!isAtelierTestAccount(user.email) && !isAtelierProfessionalPreview(process.env, user.email)) return error(404)
  const result = await strapiAuthFetch<{ data: UnreadSummary }>('/atelier/messages/unread', { next: { revalidate: 0 } })
  if (result.error || !result.data) return error([401, 403, 404].includes(result.status) ? result.status : 502)
  return NextResponse.json(result.data, { headers })
}

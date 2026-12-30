import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { getCurrentStrapiUser } from '@/lib/strapi-session-cookie'
import { strapiAuthFetch } from '@/lib/strapi-auth-client'
import { enforceAuthenticatedMutationOrigin } from '@/lib/public-api-security'
import { isAtelierPreviewEnabled, isAtelierProfessionalPreview, isAtelierTestAccount } from '@/lib/atelier/preview'
import { isDocumentId } from '@/lib/atelier/request'

const schema = z.object({ ids: z.array(z.string().regex(/^[A-Za-z0-9]{24}$/)).min(1).max(30).refine(ids => new Set(ids).size === ids.length) }).strict()
const headers = { 'Cache-Control': 'private, no-store' }

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const originError = enforceAuthenticatedMutationOrigin(request)
  if (originError) return originError
  const error = (message: string, status: number) => NextResponse.json({ error: message }, { status, headers })
  const { id } = await params
  if (!isAtelierPreviewEnabled(process.env) || !isDocumentId(id)) return error('Conversation introuvable', 404)
  const user = await getCurrentStrapiUser()
  if (!user) return error('Non authentifié', 401)
  if (!isAtelierTestAccount(user.email) && !isAtelierProfessionalPreview(process.env, user.email)) return error('Conversation introuvable', 404)
  const parsed = schema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return error('Messages invalides', 400)
  const result = await strapiAuthFetch<{ data: { readIds: string[] } }>(`/atelier/requests/${id}/messages/read`, { method: 'POST', body: parsed.data })
  if (result.error || !result.data) return error('Lecture non confirmée', [400, 401, 403, 404].includes(result.status) ? result.status : 502)
  return NextResponse.json(result.data, { headers })
}

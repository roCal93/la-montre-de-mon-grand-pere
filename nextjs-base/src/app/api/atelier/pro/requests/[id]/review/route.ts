import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { getCurrentStrapiUser } from '@/lib/strapi-session-cookie'
import { strapiAuthFetch } from '@/lib/strapi-auth-client'
import { enforceAuthenticatedMutationOrigin } from '@/lib/public-api-security'
import { isAtelierProfessionalPreview } from '@/lib/atelier/preview'
import { isDocumentId } from '@/lib/atelier/request'

const schema = z.object({
  action: z.enum(['request_info', 'accept', 'refuse']),
  message: z.string().trim().min(3).max(4000),
  expectedVersion: z.number().int().min(0).max(999999),
}).strict()

function error(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const originError = enforceAuthenticatedMutationOrigin(request)
  if (originError) return originError
  const user = await getCurrentStrapiUser()
  if (!user) return error('Non authentifié', 401)
  if (!isAtelierProfessionalPreview(process.env, user.email)) return error('Demande introuvable', 404)
  const { id } = await params
  if (!isDocumentId(id)) return error('Demande introuvable', 404)
  const parsed = schema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return error('Décision invalide : renseignez une réponse.', 400)

  // Forward only the authenticated user's JWT. Strapi verifies the current role and transition.
  const result = await strapiAuthFetch<{ data: unknown }>(`/atelier/pro/requests/${id}/review`, { method: 'POST', body: parsed.data })
  if (result.error || !result.data) {
    if (result.status === 409) return error('Cette demande a changé. Actualisez la page avant de continuer.', 409)
    if ([401, 403, 404].includes(result.status)) return error('Accès refusé ou demande introuvable.', result.status)
    if (result.status === 400) return error('Décision invalide.', 400)
    return error('Impossible d’enregistrer la décision. Vérifiez son état avant de réessayer.', 502)
  }
  return NextResponse.json(result.data, { headers: { 'Cache-Control': 'private, no-store' } })
}

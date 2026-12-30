import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { getCurrentStrapiUser } from '@/lib/strapi-session-cookie'
import { strapiAuthFetch } from '@/lib/strapi-auth-client'
import { enforceAuthenticatedMutationOrigin } from '@/lib/public-api-security'
import { isAtelierPreviewEnabled, isAtelierProfessionalPreview, isAtelierTestAccount } from '@/lib/atelier/preview'
import { isDocumentId } from '@/lib/atelier/request'
import type { ThreadPage, ThreadEntry } from '@/lib/atelier/thread'

const messageSchema = z.object({
  body: z.string().trim().min(1).max(4000),
  submissionId: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i),
}).strict()

const headers = { 'Cache-Control': 'private, no-store' }
function error(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers })
}

async function authorize(id: string) {
  if (!isAtelierPreviewEnabled(process.env) || !isDocumentId(id)) return error('Conversation introuvable', 404)
  const user = await getCurrentStrapiUser()
  if (!user) return error('Non authentifié', 401)
  if (!isAtelierTestAccount(user.email) && !isAtelierProfessionalPreview(process.env, user.email)) return error('Conversation introuvable', 404)
  return null
}

function upstreamError(status: number) {
  if (status === 401) return error('Non authentifié', 401)
  if (status === 403) return error('Accès à la conversation refusé', 403)
  if (status === 404) return error('Conversation introuvable', 404)
  if (status === 409) return error('Identifiant de message déjà utilisé. Actualisez la conversation.', 409)
  if (status === 400) return error('Données invalides.', 400)
  return error('La conversation est momentanément indisponible.', 502)
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const denied = await authorize(id)
  if (denied) return denied
  const before = request.nextUrl.searchParams.getAll('before')
  if (before.length > 1 || (before.length === 1 && (!/^[1-9][0-9]{0,14}$/.test(before[0]) || !Number.isSafeInteger(Number(before[0]))))) {
    return error('Curseur invalide', 400)
  }
  const suffix = before.length ? `?before=${encodeURIComponent(before[0])}` : ''
  const result = await strapiAuthFetch<{ data: ThreadPage }>(`/atelier/requests/${id}/messages${suffix}`, { next: { revalidate: 0 } })
  if (result.error || !result.data) return upstreamError(result.status)
  return NextResponse.json(result.data, { headers })
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const originError = enforceAuthenticatedMutationOrigin(request)
  if (originError) return originError
  const { id } = await params
  const denied = await authorize(id)
  if (denied) return denied
  const parsed = messageSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return error('Message invalide : 1 à 4000 caractères', 400)
  const result = await strapiAuthFetch<{ data: ThreadEntry; replayed: boolean }>(`/atelier/requests/${id}/messages`, { method: 'POST', body: parsed.data })
  if (result.error || !result.data) return upstreamError(result.status)
  return NextResponse.json(result.data, { status: result.status === 201 ? 201 : 200, headers })
}

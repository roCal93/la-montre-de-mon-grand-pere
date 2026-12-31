import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { getStrapiSessionJwt } from '@/lib/strapi-session-cookie'
import { getStrapiUserFromJwt } from '@/lib/strapi-login'
import { enforceAuthenticatedMutationOrigin } from '@/lib/public-api-security'
import { isAtelierPreviewEnabled, isAtelierProfessionalPreview, isAtelierTestAccount } from '@/lib/atelier/preview'
import { isDocumentId } from '@/lib/atelier/request'

const expectedVersion = z.number().int().min(0).max(204)
const command = z.discriminatedUnion('action', [
  z.object({ action: z.literal('finalize'), expectedVersion, report: z.string().trim().min(3).max(4000), confirmSimulation: z.literal(true) }).strict(),
  z.object({ action: z.literal('simulate_balance'), expectedVersion: z.literal(0), reportId: z.string().regex(/^[a-zA-Z0-9]{24}$/), confirmSimulation: z.literal(true) }).strict(),
  z.object({ action: z.literal('simulate_return'), expectedVersion, carrier: z.string().trim().min(1).max(100), tracking: z.string().trim().min(1).max(150), confirmSimulation: z.literal(true) }).strict(),
  z.object({ action: z.literal('simulate_delivery'), expectedVersion, confirmSimulation: z.literal(true) }).strict(),
  z.object({ action: z.literal('record_photo'), expectedVersion, phase: z.enum(['before', 'during', 'after']),
    label: z.string().trim().min(1).max(150), detail: z.string().trim().max(2000), shared: z.boolean(),
    photo: z.string().min(16).max(Math.ceil(320 * 1024 / 3) * 4).regex(/^\/9j\/[A-Za-z0-9+/]*={0,2}$/) }).strict(),
  z.object({ action: z.literal('record'), expectedVersion, kind: z.enum(['operation', 'part', 'note', 'control']),
    label: z.string().trim().min(1).max(150), detail: z.string().trim().min(1).max(4000), shared: z.boolean(),
    outcome: z.enum(['pass', 'fail', 'not_performed']).optional() }).strict(),
  z.object({ action: z.literal('record_measurement'), expectedVersion, shared: z.boolean(),
    measurements: z.object({
      phase: z.enum(['before', 'during', 'after']), measuredOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
      frequency: z.number().int().min(1).max(10000000).nullable(), liftAngle: z.number().min(1).max(180).nullable(),
      conditions: z.string().trim().max(2000),
      rows: z.array(z.object({ position: z.enum(['CH', 'CB', '3H', '6H', '9H', '12H']), rate: z.number().min(-99999).max(99999).nullable(),
        amplitude: z.number().min(0).max(500).nullable(), beatError: z.number().min(0).max(100).nullable() }).strict()).min(1).max(6),
    }).strict() }).strict(),
  z.object({ action: z.literal('transition'), expectedVersion, next: z.enum(['in_progress', 'awaiting_part', 'quality_control']) }).strict(),
])
const headers = { 'Cache-Control': 'private, no-store, max-age=0' }
function fail(error: string, status: number) { return NextResponse.json({ error }, { status, headers }) }

async function proxy(req: NextRequest, id: string, write: boolean) {
  if (!isAtelierPreviewEnabled(process.env) || !isDocumentId(id)) return fail('Dossier introuvable.', 404)
  if (write) {
    const originError = enforceAuthenticatedMutationOrigin(req)
    if (originError) return originError
  }
  try {
    const jwt = await getStrapiSessionJwt()
    if (!jwt) return fail('Non authentifié.', 401)
    const user = await getStrapiUserFromJwt(jwt)
    if (!user) return fail('Non authentifié.', 401)
    const professional = isAtelierProfessionalPreview(process.env, user.email)
    if (!professional && !isAtelierTestAccount(user.email)) return fail('Dossier introuvable.', 404)
    let body: string | undefined
    if (write) {
      const parsed = command.safeParse(await req.json().catch(() => null))
      if (!parsed.success) return fail('Vérifiez les informations de l’intervention.', 400)
      if (professional === (parsed.data.action === 'simulate_balance')) return fail('Action non autorisée.', 403)
      body = JSON.stringify(parsed.data)
    }
    const result = await fetch(`${process.env.NEXT_PUBLIC_STRAPI_URL}/api/atelier/requests/${id}/work`, {
      method: write ? 'POST' : 'GET', headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
      ...(body !== undefined ? { body } : {}), cache: 'no-store', redirect: 'error',
    })
    if (!result.ok) {
      if (result.status === 409) return fail('Ce dossier a changé ou cette action n’est plus possible. Actualisez.', 409)
      if (result.status === 400) return fail('Informations de travail invalides.', 400)
      if ([401, 403, 404].includes(result.status)) return fail('Dossier introuvable ou accès refusé.', result.status)
      return fail('Journal momentanément indisponible.', 502)
    }
    const data = await result.json().catch(() => null)
    if (!data?.data || !Array.isArray(data.data.entries)) return fail('Réponse du journal invalide.', 502)
    return NextResponse.json(data, { headers })
  } catch {
    return fail('Impossible de confirmer cette action. Actualisez le dossier.', 502)
  }
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return proxy(req, (await params).id, false)
}
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return proxy(req, (await params).id, true)
}

import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { getStrapiSessionJwt } from '@/lib/strapi-session-cookie'
import { getStrapiUserFromJwt } from '@/lib/strapi-login'
import { enforceAuthenticatedMutationOrigin } from '@/lib/public-api-security'
import { isAtelierPreviewEnabled, isAtelierProfessionalPreview, isAtelierTestAccount } from '@/lib/atelier/preview'
import { isDocumentId } from '@/lib/atelier/request'

const expectedVersion = z.number().int().min(0).max(999999)
const cents = z.number().int().min(0).max(10000000)
const quoteVersion = z.number().int().min(1).max(20)
const line = z.object({
  category: z.enum(['diagnostic', 'transport', 'labour', 'parts', 'other']),
  label: z.string().trim().min(1).max(150), quantity: z.number().int().min(1).max(100), unitCents: cents,
}).strict()
const command = z.discriminatedUnion('action', [
  z.object({ action: z.literal('simulate_reception'), expectedVersion, forfaitCents: cents, confirmSimulation: z.literal(true) }).strict(),
  z.object({ action: z.literal('diagnose'), expectedVersion, diagnosis: z.string().trim().min(3).max(4000) }).strict(),
  z.object({ action: z.literal('publish'), expectedVersion, lines: z.array(line).min(2).max(20),
    validityDays: z.number().int().min(1).max(90), replacesVersion: z.number().int().min(0).max(20) }).strict(),
  z.object({ action: z.literal('accept'), expectedVersion, quoteVersion, confirmed: z.literal(true) }).strict(),
  z.object({ action: z.literal('refuse'), expectedVersion, quoteVersion, reason: z.string().trim().max(2000) }).strict(),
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
      if (!parsed.success) return fail('Vérifiez les informations du devis.', 400)
      const customerAction = parsed.data.action === 'accept' || parsed.data.action === 'refuse'
      if (professional === customerAction) return fail('Action non autorisée.', 403)
      body = JSON.stringify(parsed.data)
    }
    const result = await fetch(`${process.env.NEXT_PUBLIC_STRAPI_URL}/api/atelier/requests/${id}/quotes`, {
      method: write ? 'POST' : 'GET', headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
      ...(body !== undefined ? { body } : {}), cache: 'no-store', redirect: 'error',
    })
    if (!result.ok) {
      if (result.status === 409) return fail('Ce dossier a changé ou cette action n’est plus possible. Actualisez.', 409)
      if (result.status === 400) return fail('Vérifiez le dossier, les lignes et les montants. Le total doit couvrir le forfait initial.', 400)
      if ([401, 403, 404].includes(result.status)) return fail('Dossier introuvable ou accès refusé.', result.status)
      return fail('Devis momentanément indisponible.', 502)
    }
    const data = await result.json().catch(() => null)
    if (!data?.data || !Array.isArray(data.data.quotes)) return fail('Réponse de devis invalide.', 502)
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

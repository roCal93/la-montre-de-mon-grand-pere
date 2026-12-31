import { NextRequest, NextResponse } from 'next/server'
import { getStrapiSessionJwt } from '@/lib/strapi-session-cookie'
import { getStrapiUserFromJwt } from '@/lib/strapi-login'
import { enforceAuthenticatedMutationOrigin } from '@/lib/public-api-security'
import { isAtelierPreviewEnabled, isAtelierTestAccount } from '@/lib/atelier/preview'
import { parseAtelierSubmission, toStrapiSubmission } from '@/lib/atelier/request'

const fail = (error: string, status: number) => NextResponse.json({ error }, { status })

export async function POST(req: NextRequest) {
  if (!isAtelierPreviewEnabled(process.env)) return fail('Parcours Atelier indisponible.', 403)
  const originError = enforceAuthenticatedMutationOrigin(req)
  if (originError) return originError

  try {
    // The customer pages authenticate with Strapi's httpOnly session cookie.
    // Verify that exact JWT against /users/me and reuse it for the write.
    const jwt = await getStrapiSessionJwt()
    if (!jwt) return fail('Votre session a expiré. Reconnectez-vous.', 401)
    const user = await getStrapiUserFromJwt(jwt)
    if (!user || !Number.isSafeInteger(user.id) || user.id <= 0) return fail('Votre session a expiré. Reconnectez-vous.', 401)
    if (!isAtelierTestAccount(user.email)) return fail('Parcours réservé aux comptes de test.', 403)

    const parsed = parseAtelierSubmission(await req.json().catch(() => null))
    if (!parsed) return fail('Vérifiez les informations et les deux photos obligatoires de votre demande.', 400)

    // All writes use the caller's own JWT. No service token or customer override.
    const result = await fetch(`${process.env.NEXT_PUBLIC_STRAPI_URL}/api/service-requests`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ data: toStrapiSubmission(parsed) }),
      redirect: 'error',
      cache: 'no-store',
    })
    const body = await result.json().catch(() => null) as { data?: { documentId?: string } } | null

    if (!result.ok || !body?.data?.documentId) {
      const messages: Record<number, string> = {
        400: 'Vérifiez les informations et les photos de votre demande (face et fond obligatoires).',
        401: 'Votre session a expiré. Reconnectez-vous.',
        403: 'Cette demande n’est pas autorisée.',
        404: 'La montre sélectionnée est introuvable.',
        409: 'Cette soumission existe déjà avec des informations différentes.',
      }
      const status = messages[result.status] ? result.status : 503
      return fail(messages[status] ?? 'Impossible de confirmer l’envoi. Réessayez sans modifier votre demande.', status)
    }

    // No service token or public media upload; Strapi validates and stores the private photo set.
    return NextResponse.json({ ok: true }, { status: result.status === 200 ? 200 : 201 })
  } catch {
    return fail('Impossible de confirmer l’envoi. Réessayez sans modifier votre demande.', 503)
  }
}

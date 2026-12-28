import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import { getCurrentStrapiUser } from '@/lib/strapi-session-cookie'
import { strapiAuthPost } from '@/lib/strapi-auth-client'
import { enforceAuthenticatedMutationOrigin } from '@/lib/public-api-security'
import { isAtelierPreviewEnabled, isAtelierTestAccount } from '@/lib/atelier/preview'
import { parseAtelierSubmission, toStrapiSubmission } from '@/lib/atelier/request'

const fail = (error: string, status: number) => NextResponse.json({ error }, { status })

export async function POST(req: NextRequest) {
  if (!isAtelierPreviewEnabled(process.env)) return fail('Parcours Atelier indisponible.', 403)
  const originError = enforceAuthenticatedMutationOrigin(req)
  if (originError) return originError

  try {
    const session = await auth()
    const user = await getCurrentStrapiUser()
    if (!session?.user || !user || session.user.id !== String(user.id)) return fail('Non authentifié.', 401)
    if (!isAtelierTestAccount(user.email)) return fail('Parcours réservé aux comptes de test.', 403)

    const parsed = parseAtelierSubmission(await req.json().catch(() => null))
    if (!parsed) return fail('Vérifiez les informations de votre demande.', 400)

    // All writes use the caller's own JWT. No service token or customer override.
    const result = await strapiAuthPost<{ data?: { documentId?: string }; replayed?: boolean }>(
      '/service-requests', toStrapiSubmission(parsed),
    )

    if (result.error || !result.data?.data?.documentId) {
      const messages: Record<number, string> = {
        400: 'Vérifiez les informations de votre demande.',
        401: 'Votre session a expiré. Reconnectez-vous.',
        403: 'Cette demande n’est pas autorisée.',
        404: 'La montre sélectionnée est introuvable.',
        409: 'Cette soumission existe déjà avec des informations différentes.',
      }
      const status = messages[result.status] ? result.status : 503
      return fail(messages[status] ?? 'Impossible de confirmer l’envoi. Réessayez sans modifier votre demande.', status)
    }

    // Deliberately no notification emails, payments, uploads or service tokens in preview.
    return NextResponse.json({ ok: true }, { status: result.status === 200 ? 200 : 201 })
  } catch {
    return fail('Impossible de confirmer l’envoi. Réessayez sans modifier votre demande.', 503)
  }
}

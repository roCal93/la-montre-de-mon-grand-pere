/**
 * Shared Resend transactional email sender.
 * Used by the order and invoice lifecycles.
 */

const RESEND_API_URL = 'https://api.resend.com/emails'

export const SENDER_PLAIN_EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/
export const SENDER_NAMED_EMAIL_RE = /^.+<\s*[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+\s*>$/

export const toText = (value: unknown, fallback = ''): string => {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : fallback
  }
  if (typeof value === 'number') {
    return String(value)
  }
  return fallback
}

export const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

export const formatAmount = (amount: unknown, currency: unknown): string => {
  const numericAmount =
    typeof amount === 'number'
      ? amount
      : typeof amount === 'string'
        ? Number.parseFloat(amount)
        : NaN

  if (!Number.isFinite(numericAmount)) {
    return '-'
  }

  const currencyCode = toText(currency, 'EUR').toUpperCase()

  try {
    return new Intl.NumberFormat('fr-FR', {
      style: 'currency',
      currency: currencyCode,
    }).format(numericAmount)
  } catch {
    return `${numericAmount.toFixed(2)} ${currencyCode}`
  }
}

export const normalizeSenderFrom = (value: string): string => {
  const compact = value.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim()

  // Railway variables are sometimes pasted with wrapping quotes.
  const unquoted = compact.replace(/^['\"]+|['\"]+$/g, '').trim()

  if (SENDER_PLAIN_EMAIL_RE.test(unquoted) || SENDER_NAMED_EMAIL_RE.test(unquoted)) {
    return unquoted
  }

  // Fallback: support malformed "Name email@example.com" and normalize to
  // "Name <email@example.com>" (or plain email if no name is present).
  const emailMatch = unquoted.match(/([^\s@<>]+@[^\s@<>]+\.[^\s@<>]+)/)
  if (!emailMatch) {
    return unquoted
  }

  const email = emailMatch[1]
  const name = unquoted.replace(email, '').trim()
  return name ? `${name} <${email}>` : email
}

export type ResendAttachment = {
  filename: string
  content: string
}

export async function sendResendEmail(
  payload: {
    to: string
    subject: string
    html: string
    text: string
    attachments?: ResendAttachment[]
  },
  logPrefix = '[email]'
): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY
  const rawFrom = process.env.ORDER_EMAIL_FROM
  const testRecipient = process.env.ORDER_EMAIL_TEST_RECIPIENT
  const from = rawFrom ? normalizeSenderFrom(rawFrom) : ''

  const missingEnv: string[] = []
  if (!apiKey) missingEnv.push('RESEND_API_KEY')
  if (!rawFrom) missingEnv.push('ORDER_EMAIL_FROM')

  if (missingEnv.length > 0) {
    strapi.log.warn(
      `${logPrefix} Email skipped: missing environment variable(s): ${missingEnv.join(', ')}`
    )
    return false
  }

  if (!SENDER_PLAIN_EMAIL_RE.test(from) && !SENDER_NAMED_EMAIL_RE.test(from)) {
    strapi.log.warn(
      `${logPrefix} Email skipped: ORDER_EMAIL_FROM remains invalid after normalization. Expected "email@example.com" or "Name <email@example.com>"`
    )
    return false
  }

  const usingResendOnboardingFrom = from
    .toLowerCase()
    .includes('onboarding@resend.dev')

  if (usingResendOnboardingFrom && !testRecipient) {
    strapi.log.warn(
      `${logPrefix} Email skipped: ORDER_EMAIL_TEST_RECIPIENT is required when ORDER_EMAIL_FROM uses onboarding@resend.dev`
    )
    return false
  }

  const recipient = testRecipient || payload.to

  const response = await fetch(RESEND_API_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to: [recipient],
      subject: payload.subject,
      html: payload.html,
      text: payload.text,
      ...(payload.attachments && payload.attachments.length > 0
        ? { attachments: payload.attachments }
        : {}),
    }),
  })

  if (!response.ok) {
    const text = await response.text().catch(() => '')
    throw new Error(`Resend send failed (${response.status}): ${text}`)
  }

  return true
}

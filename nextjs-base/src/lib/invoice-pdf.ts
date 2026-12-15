import {
  Document,
  type DocumentProps,
  Image,
  Page,
  Text,
  View,
  StyleSheet,
  renderToBuffer,
} from '@react-pdf/renderer'
import { createElement, type ReactElement } from 'react'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import type { NextRequest } from 'next/server'
import { formatPrice } from '@/lib/currency'

// ─────────────────────────────────────────────────────────────────────────────
// Shared invoice PDF rendering (used by order invoices and custom invoices)
// ─────────────────────────────────────────────────────────────────────────────

export interface InvoiceIssuer {
  name: string
  address: string
  siret: string
  ownerName: string
  legalStatus: string
  email: string
  website: string
  phone?: string
  vatNotice: string
}

export class InvoiceIssuerConfigError extends Error {
  missing: string[]

  constructor(missing: string[]) {
    super('Invoice issuer configuration is missing')
    this.name = 'InvoiceIssuerConfigError'
    this.missing = missing
  }
}

export const PDF_TIMEOUT_MS = 25_000
export const PDF_TIMEOUT_ERROR = `PDF generation timed out after ${PDF_TIMEOUT_MS}ms`

export interface InvoicePdfParty {
  name: string
  /** Contact lines (e-mail, phone…) shown under the name. */
  lines: string[]
  addressLabel?: string
  addressLines?: string[]
}

export interface InvoicePdfLine {
  label: string
  quantity: number
  unitPrice: number
}

export interface InvoicePdfTotalRow {
  label: string
  value: string
}

export interface InvoicePdfData {
  invoiceNumber: string
  /** Already formatted (fr-FR) issue date. */
  issuedOn: string
  /** Extra meta lines under the issue date (e.g. order reference). */
  metaLines: string[]
  customer: InvoicePdfParty
  lines: InvoicePdfLine[]
  /** Rows displayed above the final total (subtotal, shipping, discount…). */
  totalRows: InvoicePdfTotalRow[]
  total: number
  /** ISO 4217 code (default EUR). */
  currency?: string
  notes?: string
  footerLines: string[]
}

export function normalizeCurrency(value: unknown): string {
  const code = typeof value === 'string' ? value.trim().toUpperCase() : ''
  return /^[A-Z]{3}$/.test(code) ? code : 'EUR'
}

export function asText(value: unknown, fallback = '-'): string {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : fallback
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value)
  }
  return fallback
}

function toReadableCompanyName(value: string): string {
  const trimmed = value.trim()
  if (/^[a-z0-9]+(?:[-_][a-z0-9]+)+$/i.test(trimmed)) {
    return trimmed.replace(/[-_]+/g, ' ')
  }
  return trimmed
}

export function getInvoiceIssuer(): InvoiceIssuer {
  const configuredCompanyName = process.env.COMPANY_NAME?.trim()
  const siteName = process.env.NEXT_PUBLIC_SITE_NAME?.trim()
  const name = asText(
    configuredCompanyName
      ? toReadableCompanyName(configuredCompanyName)
      : siteName
        ? toReadableCompanyName(siteName)
        : '',
    'La Montre de Mon Grand-Père'
  )
  const address = process.env.COMPANY_ADDRESS?.trim() ?? ''
  const siret = process.env.COMPANY_SIRET?.trim() ?? ''
  const ownerName = asText(process.env.COMPANY_OWNER_NAME, 'Romain Calmelet')
  const legalStatus = asText(
    process.env.COMPANY_LEGAL_STATUS,
    'Auto-entrepreneur / Micro-entreprise'
  )
  const email = asText(
    process.env.COMPANY_EMAIL,
    'contact@lamontredemongrandpere.com'
  )
  const website = asText(
    process.env.COMPANY_WEBSITE,
    'www.lamontredemongrandpere.com'
  )
  const phone = asText(process.env.COMPANY_PHONE, '')
  const vatNotice = asText(
    process.env.COMPANY_VAT_NOTICE,
    'TVA non applicable, art. L. 223 et s. du code des impositions sur les biens et services'
  )

  const missing: string[] = []
  if (!address) missing.push('COMPANY_ADDRESS')
  if (!siret) missing.push('COMPANY_SIRET')

  if (missing.length > 0) {
    throw new InvoiceIssuerConfigError(missing)
  }

  return {
    name,
    address,
    siret,
    ownerName,
    legalStatus,
    email,
    website,
    phone: phone || undefined,
    vatNotice,
  }
}

const DEFAULT_TIMEZONE = 'Europe/Paris'

/** Business time zone used to render dates (servers run in UTC). */
export function getInvoiceTimeZone(): string {
  const configured = process.env.COMPANY_TIMEZONE?.trim()
  if (!configured) return DEFAULT_TIMEZONE
  try {
    new Intl.DateTimeFormat('fr-FR', { timeZone: configured })
    return configured
  } catch {
    return DEFAULT_TIMEZONE
  }
}

export function formatFrDate(value: unknown, fallback = new Date()): string {
  const parsed = new Date(typeof value === 'string' ? value : NaN)
  const date = Number.isNaN(parsed.getTime()) ? fallback : parsed

  return date.toLocaleDateString('fr-FR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: getInvoiceTimeZone(),
  })
}

export function getPaymentMethodLabel(): string {
  return asText(
    process.env.COMPANY_PAYMENT_METHOD_LABEL,
    'Stripe (Carte bancaire)'
  )
}

export function formatInternalReference(productSlug?: string): string {
  if (!productSlug) return ''
  const compact = productSlug.replace(/[^a-zA-Z0-9]+/g, '-').toUpperCase()
  if (!compact) return ''
  return `Référence interne : ${compact}`
}

export function splitAddressLines(address: string): string[] {
  return address
    .split(/\r?\n+/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
}

/** True when the request carries the shared service token (Strapi → Next.js). */
export function isInvoiceServiceRequest(req: NextRequest): boolean {
  const serviceToken = process.env.INVOICE_SERVICE_TOKEN?.trim()
  const authHeader = req.headers.get('authorization') || ''
  const bearerToken = authHeader.startsWith('Bearer ')
    ? authHeader.slice('Bearer '.length).trim()
    : ''
  return Boolean(serviceToken) && bearerToken.length > 0 && bearerToken === serviceToken
}

function getLogoMimeType(filePath: string): string | undefined {
  const ext = path.extname(filePath).toLowerCase()
  if (ext === '.png') return 'image/png'
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg'
  if (ext === '.webp') return 'image/webp'
  if (ext === '.svg') return 'image/svg+xml'
  return undefined
}

export async function getCompanyLogoDataUri(): Promise<string | undefined> {
  const configuredPath = process.env.COMPANY_LOGO_PATH?.trim()
  const candidates = [
    configuredPath,
    '/images/logo.png',
    '/images/logo.svg',
    '/images/hakuna-mataweb-logo.svg',
  ].filter((value): value is string =>
    Boolean(value && value.trim().length > 0)
  )

  for (const candidate of candidates) {
    const normalizedPath = candidate.startsWith('/')
      ? candidate
      : `/${candidate}`
    const publicRelativePath = normalizedPath.replace(/^\//, '')
    const absolutePath = path.join(process.cwd(), 'public', publicRelativePath)
    const mimeType = getLogoMimeType(normalizedPath)

    if (!mimeType) {
      continue
    }

    try {
      const fileBuffer = await readFile(absolutePath)
      return `data:${mimeType};base64,${fileBuffer.toString('base64')}`
    } catch {
      continue
    }
  }

  return undefined
}

const styles = StyleSheet.create({
  page: {
    padding: 36,
    paddingBottom: 28,
    fontFamily: 'Helvetica',
    fontSize: 9,
    color: '#1c1917',
    backgroundColor: '#ffffff',
  },
  // ── Header ──────────────────────────────────────────────
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 20,
    paddingBottom: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#e5e7eb',
  },
  headerLeft: {
    width: 300,
    flexDirection: 'column',
    alignItems: 'flex-start',
  },
  headerRight: {
    flexGrow: 1,
    flexBasis: 0,
    flexDirection: 'column',
    alignItems: 'flex-end',
    paddingTop: 4,
  },
  logo: {
    width: 280,
    height: 90,
    objectFit: 'contain',
    marginBottom: 6,
  },
  logoFallback: {
    width: 280,
    fontSize: 18,
    fontFamily: 'Helvetica',
    fontWeight: 700,
    color: '#111827',
    marginBottom: 10,
  },
  companyNameHeader: {
    fontSize: 13,
    fontFamily: 'Helvetica',
    fontWeight: 700,
    color: '#111827',
    marginBottom: 3,
  },
  companySubHeader: {
    fontSize: 8,
    color: '#6b7280',
    width: 280,
    textAlign: 'center',
  },
  invoicePanel: {
    minWidth: 240,
    alignItems: 'flex-end',
  },
  invoiceTitle: {
    fontSize: 25,
    fontFamily: 'Helvetica',
    fontWeight: 700,
    color: '#111827',
    letterSpacing: 1.2,
    marginBottom: 8,
  },
  invoiceBadge: {
    backgroundColor: '#111827',
    color: '#ffffff',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 4,
    fontSize: 7.4,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    marginBottom: 8,
  },
  invoiceMetaGroup: {
    alignItems: 'flex-end',
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: '#e5e7eb',
  },
  invoiceMeta: {
    fontSize: 8.2,
    color: '#6b7280',
    marginBottom: 3,
    textAlign: 'right',
  },
  // ── Info cards ──────────────────────────────────────────
  infoRow: {
    flexDirection: 'row',
    marginBottom: 16,
  },
  infoCardLeft: {
    flexGrow: 1,
    flexBasis: 0,
    backgroundColor: '#f9fafb',
    borderWidth: 1,
    borderColor: '#e5e7eb',
    borderRadius: 6,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginRight: 10,
  },
  infoCardRight: {
    flexGrow: 1,
    flexBasis: 0,
    backgroundColor: '#f9fafb',
    borderWidth: 1,
    borderColor: '#e5e7eb',
    borderRadius: 6,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  cardLabel: {
    fontSize: 7.2,
    fontFamily: 'Helvetica',
    fontWeight: 700,
    color: '#9ca3af',
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginBottom: 6,
  },
  cardName: {
    fontSize: 10,
    fontFamily: 'Helvetica',
    fontWeight: 700,
    color: '#111827',
    marginBottom: 3,
  },
  cardLine: {
    fontSize: 8.4,
    color: '#4b5563',
    marginBottom: 1.5,
    lineHeight: 1.35,
  },
  cardSubLabel: {
    fontSize: 7.2,
    color: '#9ca3af',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginTop: 7,
    marginBottom: 3,
  },
  // ── Table ───────────────────────────────────────────────
  sectionLabel: {
    fontSize: 7.2,
    fontFamily: 'Helvetica',
    fontWeight: 700,
    color: '#9ca3af',
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginBottom: 6,
  },
  table: {
    borderWidth: 1,
    borderColor: '#e5e7eb',
    borderRadius: 6,
    overflow: 'hidden',
    marginBottom: 10,
  },
  tableHeader: {
    flexDirection: 'row',
    backgroundColor: '#111827',
  },
  tableRow: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: '#e5e7eb',
  },
  tableRowAlt: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: '#e5e7eb',
    backgroundColor: '#f9fafb',
  },
  tableRowLast: {
    borderBottomWidth: 0,
  },
  cellHeader: {
    paddingVertical: 7,
    paddingHorizontal: 9,
    fontSize: 7.5,
    fontFamily: 'Helvetica',
    fontWeight: 700,
    color: '#ffffff',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  cell: {
    paddingVertical: 8,
    paddingHorizontal: 9,
    fontSize: 8.8,
    color: '#1f2937',
    lineHeight: 1.4,
  },
  cellDesignation: { flexGrow: 3, flexBasis: 0 },
  cellQuantity: { flexGrow: 0.7, flexBasis: 0, textAlign: 'center' },
  cellUnitPrice: { flexGrow: 1.2, flexBasis: 0, textAlign: 'right' },
  cellTotalCol: { flexGrow: 1.2, flexBasis: 0, textAlign: 'right' },
  // ── Totals ──────────────────────────────────────────────
  totalsWrapper: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginBottom: 6,
  },
  totalsBox: {
    width: 224,
    borderWidth: 1,
    borderColor: '#e5e7eb',
    borderRadius: 6,
    overflow: 'hidden',
  },
  totalsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderBottomWidth: 1,
    borderBottomColor: '#e5e7eb',
  },
  totalsLabel: {
    fontSize: 8.5,
    color: '#4b5563',
  },
  totalsValue: {
    fontSize: 8.5,
    color: '#1f2937',
  },
  totalRowFinal: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: '#111827',
  },
  totalLabelFinal: {
    fontSize: 9.5,
    fontFamily: 'Helvetica',
    fontWeight: 700,
    color: '#ffffff',
    letterSpacing: 0.5,
  },
  totalValueFinal: {
    fontSize: 9.5,
    fontFamily: 'Helvetica',
    fontWeight: 700,
    color: '#ffffff',
  },
  taxNote: {
    fontSize: 7.8,
    color: '#9ca3af',
    fontStyle: 'italic',
    marginBottom: 14,
    textAlign: 'right',
  },
  // ── Notes ───────────────────────────────────────────────
  notesBox: {
    backgroundColor: '#f9fafb',
    borderWidth: 1,
    borderColor: '#e5e7eb',
    borderRadius: 6,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 14,
  },
  notesText: {
    fontSize: 8.4,
    color: '#4b5563',
    lineHeight: 1.45,
  },
  // ── Footer ──────────────────────────────────────────────
  footer: {
    marginTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#e5e7eb',
    paddingTop: 8,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  footerLeft: {
    fontSize: 7.5,
    color: '#9ca3af',
    lineHeight: 1.6,
  },
  footerRight: {
    fontSize: 7.5,
    color: '#9ca3af',
    textAlign: 'right',
  },
})

export function InvoicePdfDocument({
  data,
  logoSrc,
}: {
  data: InvoicePdfData
  logoSrc?: string
}) {
  const issuer = getInvoiceIssuer()
  const issuerAddressLines = splitAddressLines(issuer.address)
  const { customer } = data
  const lines = Array.isArray(data.lines) ? data.lines : []
  const customerAddressLines = customer.addressLines ?? []
  const notes = asText(data.notes, '')
  const currency = normalizeCurrency(data.currency)

  return createElement(
    Document,
    null,
    createElement(
      Page,
      { size: 'A4', style: styles.page },

      // ── Header: logo à gauche, numéro/date à droite ──
      createElement(
        View,
        { style: styles.header },
        createElement(
          View,
          { style: styles.headerLeft },
          logoSrc
            ? createElement(Image, { src: logoSrc, style: styles.logo })
            : createElement(Text, { style: styles.logoFallback }, issuer.name),
          createElement(
            Text,
            { style: styles.companySubHeader },
            issuer.legalStatus
          )
        ),
        createElement(
          View,
          { style: styles.headerRight },
          createElement(
            View,
            { style: styles.invoicePanel },
            createElement(Text, { style: styles.invoiceTitle }, 'FACTURE'),
            createElement(
              Text,
              { style: styles.invoiceBadge },
              `N° ${data.invoiceNumber}`
            ),
            createElement(
              View,
              { style: styles.invoiceMetaGroup },
              createElement(
                Text,
                { style: styles.invoiceMeta },
                `Émise le ${data.issuedOn}`
              ),
              ...data.metaLines.map((line, i) =>
                createElement(
                  Text,
                  { key: `meta-${i}`, style: styles.invoiceMeta },
                  line
                )
              )
            )
          )
        )
      ),

      // ── Cartes DE / POUR ──
      createElement(
        View,
        { style: styles.infoRow },
        // Carte émetteur
        createElement(
          View,
          { style: styles.infoCardLeft },
          createElement(Text, { style: styles.cardLabel }, 'De'),
          createElement(Text, { style: styles.cardName }, issuer.name),
          createElement(
            Text,
            { style: styles.cardLine },
            `Responsable : ${issuer.ownerName}`
          ),
          ...issuerAddressLines.map((line, i) =>
            createElement(
              Text,
              { key: `il-${i}`, style: styles.cardLine },
              line
            )
          ),
          createElement(
            Text,
            { style: styles.cardLine },
            `SIRET : ${issuer.siret}`
          ),
          createElement(Text, { style: styles.cardLine }, issuer.email),
          createElement(Text, { style: styles.cardLine }, issuer.website),
          issuer.phone
            ? createElement(Text, { style: styles.cardLine }, issuer.phone)
            : null
        ),
        // Carte client
        createElement(
          View,
          { style: styles.infoCardRight },
          createElement(Text, { style: styles.cardLabel }, 'Pour'),
          createElement(
            Text,
            { style: styles.cardName },
            asText(customer.name, 'Client')
          ),
          ...customer.lines.map((line, i) =>
            createElement(
              Text,
              { key: `cl-${i}`, style: styles.cardLine },
              line
            )
          ),
          customer.addressLabel && customerAddressLines.length > 0
            ? createElement(
                Text,
                { style: styles.cardSubLabel },
                customer.addressLabel
              )
            : null,
          ...customerAddressLines.map((line, i) =>
            createElement(
              Text,
              { key: `ca-${i}`, style: styles.cardLine },
              line
            )
          )
        )
      ),

      // ── Tableau des articles ──
      createElement(Text, { style: styles.sectionLabel }, 'Articles'),
      createElement(
        View,
        { style: styles.table },
        createElement(
          View,
          { style: styles.tableHeader },
          createElement(
            Text,
            { style: [styles.cellHeader, styles.cellDesignation] },
            'Désignation'
          ),
          createElement(
            Text,
            { style: [styles.cellHeader, styles.cellQuantity] },
            'Qté'
          ),
          createElement(
            Text,
            { style: [styles.cellHeader, styles.cellUnitPrice] },
            'P.U.'
          ),
          createElement(
            Text,
            { style: [styles.cellHeader, styles.cellTotalCol] },
            'Total'
          )
        ),
        ...lines.map((item, i) => {
          const isLast = i === lines.length - 1
          const baseRow = i % 2 === 1 ? styles.tableRowAlt : styles.tableRow
          const rowStyle = isLast ? [baseRow, styles.tableRowLast] : baseRow
          const quantity = Number(item.quantity) || 0
          const unitPrice = Number(item.unitPrice) || 0
          return createElement(
            View,
            { key: i, style: rowStyle },
            createElement(
              Text,
              { style: [styles.cell, styles.cellDesignation] },
              item.label
            ),
            createElement(
              Text,
              { style: [styles.cell, styles.cellQuantity] },
              String(quantity)
            ),
            createElement(
              Text,
              { style: [styles.cell, styles.cellUnitPrice] },
              formatPrice(unitPrice, currency)
            ),
            createElement(
              Text,
              { style: [styles.cell, styles.cellTotalCol] },
              formatPrice(unitPrice * quantity, currency)
            )
          )
        }),
        lines.length === 0
          ? createElement(
              View,
              { style: styles.tableRow },
              createElement(
                Text,
                { style: [styles.cell, styles.cellDesignation] },
                'Aucune ligne article disponible.'
              )
            )
          : null
      ),

      // ── Totaux (alignés à droite) ──
      createElement(
        View,
        { style: styles.totalsWrapper },
        createElement(
          View,
          { style: styles.totalsBox },
          ...data.totalRows.map((row, i) =>
            createElement(
              View,
              { key: `tr-${i}`, style: styles.totalsRow },
              createElement(Text, { style: styles.totalsLabel }, row.label),
              createElement(Text, { style: styles.totalsValue }, row.value)
            )
          ),
          createElement(
            View,
            { style: styles.totalRowFinal },
            createElement(Text, { style: styles.totalLabelFinal }, 'Total'),
            createElement(
              Text,
              { style: styles.totalValueFinal },
              formatPrice(data.total, currency)
            )
          )
        )
      ),

      // Note TVA
      createElement(Text, { style: styles.taxNote }, issuer.vatNotice),

      // ── Notes libres ──
      notes
        ? createElement(
            View,
            { style: styles.notesBox },
            createElement(Text, { style: styles.cardLabel }, 'Notes'),
            createElement(Text, { style: styles.notesText }, notes)
          )
        : null,

      // ── Footer ──
      createElement(
        View,
        { style: styles.footer },
        createElement(
          View,
          null,
          ...data.footerLines.map((line, i) =>
            createElement(
              Text,
              { key: `fl-${i}`, style: styles.footerLeft },
              line
            )
          )
        ),
        createElement(
          Text,
          { style: styles.footerRight },
          'Document généré automatiquement'
        )
      )
    )
  )
}

/** Renders the PDF with the shared timeout. Throws InvoiceIssuerConfigError / timeout errors. */
export async function renderInvoicePdfBuffer(
  data: InvoicePdfData
): Promise<Buffer> {
  const logoSrc = await getCompanyLogoDataUri()
  const pdfDocument = createElement(InvoicePdfDocument, {
    data,
    logoSrc,
  }) as unknown as ReactElement<DocumentProps>

  let timeoutHandle: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      renderToBuffer(pdfDocument),
      new Promise<never>((_, reject) => {
        timeoutHandle = setTimeout(
          () => reject(new Error(PDF_TIMEOUT_ERROR)),
          PDF_TIMEOUT_MS
        )
      }),
    ])
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle)
  }
}

export function isPdfTimeoutError(error: unknown): boolean {
  return error instanceof Error && error.message === PDF_TIMEOUT_ERROR
}

/**
 * Pure helpers for invoice totals (no Strapi dependency, easy to reason about).
 */

export type InvoiceLineInput = {
  label?: unknown
  description?: unknown
  quantity?: unknown
  unitPrice?: unknown
  total?: unknown
  [key: string]: unknown
}

export type InvoiceDiscountType = 'montant' | 'pourcentage'

const toNumber = (value: unknown, fallback = 0): number => {
  const parsed =
    typeof value === 'number'
      ? value
      : typeof value === 'string'
        ? Number.parseFloat(value)
        : NaN
  return Number.isFinite(parsed) ? parsed : fallback
}

export const roundMoney = (value: number): number =>
  Math.round((value + Number.EPSILON) * 100) / 100

/** Recomputes each line `total` from quantity × unitPrice. */
export function normalizeLineItems<T extends InvoiceLineInput>(lines: T[]): T[] {
  return lines.map((line) => {
    const quantity = Math.max(1, Math.trunc(toNumber(line.quantity, 1)))
    const unitPrice = Math.max(0, toNumber(line.unitPrice, 0))
    return {
      ...line,
      quantity,
      unitPrice,
      total: roundMoney(quantity * unitPrice),
    }
  })
}

export function computeInvoiceTotals(params: {
  lineItems: InvoiceLineInput[]
  discountType?: unknown
  discountValue?: unknown
}): { subtotal: number; discountAmount: number; total: number } {
  const subtotal = roundMoney(
    params.lineItems.reduce((sum, line) => sum + toNumber(line.total, 0), 0)
  )

  const discountType: InvoiceDiscountType =
    params.discountType === 'pourcentage' ? 'pourcentage' : 'montant'
  const discountValue = Math.max(0, toNumber(params.discountValue, 0))

  const rawDiscount =
    discountType === 'pourcentage'
      ? subtotal * (Math.min(discountValue, 100) / 100)
      : discountValue

  const discountAmount = roundMoney(Math.min(rawDiscount, subtotal))
  const total = roundMoney(Math.max(0, subtotal - discountAmount))

  return { subtotal, discountAmount, total }
}

import type { Core } from '@strapi/strapi'
import { roundMoney } from './totals'

export const INVOICE_LINE_ITEM_UID = 'invoice.line-item'

const toNumber = (value: unknown): number | undefined => {
  const parsed =
    typeof value === 'number'
      ? value
      : typeof value === 'string'
        ? Number.parseFloat(value)
        : NaN
  return Number.isFinite(parsed) ? parsed : undefined
}

type LineData = Record<string, unknown> & {
  quantity?: unknown
  unitPrice?: unknown
  total?: unknown
}

function setLineTotal(data: LineData, fallback?: { quantity?: unknown; unitPrice?: unknown }) {
  const quantity = toNumber(data.quantity) ?? toNumber(fallback?.quantity) ?? 1
  const unitPrice = toNumber(data.unitPrice) ?? toNumber(fallback?.unitPrice) ?? 0
  data.total = roundMoney(Math.max(1, Math.trunc(quantity)) * Math.max(0, unitPrice))
}

/**
 * Keeps `total` = quantity × unitPrice on every invoice line.
 * Components have no lifecycles.ts file, so this is registered from bootstrap.
 */
export function registerInvoiceLineItemLifecycles(strapi: Core.Strapi) {
  strapi.db.lifecycles.subscribe({
    models: [INVOICE_LINE_ITEM_UID],

    beforeCreate(event) {
      const data = (event.params?.data ?? {}) as LineData
      setLineTotal(data)
      event.params.data = data
    },

    async beforeUpdate(event) {
      const data = (event.params?.data ?? {}) as LineData
      if (!('quantity' in data) && !('unitPrice' in data)) return

      let fallback: { quantity?: unknown; unitPrice?: unknown } | undefined
      if (!('quantity' in data) || !('unitPrice' in data)) {
        const where = (event.params?.where ?? {}) as Record<string, unknown>
        fallback =
          (await strapi.db.query(INVOICE_LINE_ITEM_UID).findOne({
            where,
            select: ['quantity', 'unitPrice'],
          })) ?? undefined
      }

      setLineTotal(data, fallback)
      event.params.data = data
    },
  })
}

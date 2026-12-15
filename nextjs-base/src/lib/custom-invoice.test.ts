import { beforeEach, describe, expect, it } from 'vitest'
import { customInvoiceToPdfData } from './custom-invoice'
import { renderInvoicePdfBuffer } from './invoice-pdf'

describe('custom invoice real render', () => {
  beforeEach(() => {
    process.env.COMPANY_ADDRESS = '12 rue des Tests\n75000 Paris'
    process.env.COMPANY_SIRET = '12345678900012'
  })

  it('renders a PDF with discount and notes without throwing', async () => {
    const buffer = await renderInvoicePdfBuffer(
      customInvoiceToPdfData({
        documentId: 'inv_abcdef12',
        invoiceNumber: 'FAC-2026-0001',
        invoiceDate: '2026-05-02',
        invoice_status: 'payee',
        customerName: 'Jeanne Martin',
        customerEmail: 'jeanne@example.com',
        customerAddress: '4 rue des Horlogers\n25000 Besançon',
        lineItems: [
          { label: 'Révision complète', quantity: 1, unitPrice: 250 },
          { label: 'Verre saphir', description: 'Ø 32 mm', quantity: 2, unitPrice: 40 },
        ],
        discountType: 'montant',
        discountValue: 30,
        subtotal: 330,
        discountAmount: 30,
        total: 300,
        paymentMethod: 'Espèces',
        paidAt: '2026-05-03T10:00:00.000Z',
        notes: 'Garantie atelier 12 mois.',
      })
    )

    expect(buffer.length).toBeGreaterThan(0)
    expect(buffer.subarray(0, 4).toString()).toBe('%PDF')
  })
})

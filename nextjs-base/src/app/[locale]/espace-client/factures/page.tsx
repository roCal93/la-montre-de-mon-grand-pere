import { redirect } from 'next/navigation'
import { getCurrentStrapiUser } from '@/lib/strapi-session-cookie'
import { formatPrice } from '@/lib/currency'
import { formatFrDate, normalizeCurrency } from '@/lib/invoice-pdf'

interface InvoiceLine {
  label: string
  quantity: number
}

interface Invoice {
  documentId: string
  invoiceNumber?: string | null
  invoiceDate?: string | null
  createdAt: string
  invoice_status: string
  total?: number | null
  currency?: string | null
  lineItems?: InvoiceLine[]
  watchFile?: { reference?: string | null } | null
}

interface OrderLineItem {
  productName: string
}

interface OnlineOrder {
  documentId: string
  createdAt: string
  total: number
  currency: string
  lineItems?: OrderLineItem[]
}

interface StrapiList<T> {
  data: T[]
}

const STATUS_LABELS: Record<string, string> = {
  emise: 'À régler',
  payee: 'Réglée',
  annulee: 'Annulée',
}

const STATUS_COLORS: Record<string, string> = {
  emise: 'bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-300',
  payee:
    'bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-300',
  annulee:
    'bg-stone-100 text-stone-600 dark:bg-neutral-700 dark:text-neutral-300',
}

export default async function FacturesPage({
  params,
}: {
  params: Promise<{ locale: string }>
}) {
  const { locale } = await params
  const strapiUser = await getCurrentStrapiUser()
  if (!strapiUser) redirect(`/${locale}/espace-client/connexion`)

  const strapiUrl = process.env.NEXT_PUBLIC_STRAPI_URL
  const token = process.env.STRAPI_API_TOKEN
  const email = encodeURIComponent(strapiUser.email)

  const filters = [
    'filters[invoice_status][$ne]=brouillon',
    `filters[$or][0][customerEmail][$eqi]=${email}`,
    `filters[$or][1][customer][email][$eqi]=${email}`,
    `filters[$or][2][customer][id][$eq]=${strapiUser.id}`,
  ].join('&')

  const headers = { Authorization: `Bearer ${token}` }
  const [invoicesRes, ordersRes] = await Promise.all([
    fetch(
      `${strapiUrl}/api/invoices?${filters}&sort=invoiceDate:desc&populate[lineItems]=true&populate[watchFile][fields][0]=reference`,
      { headers, cache: 'no-store' }
    ),
    fetch(
      `${strapiUrl}/api/orders?filters[$or][0][customer][id][$eq]=${strapiUser.id}&filters[$or][1][customerEmail][$eqi]=${email}&sort=createdAt:desc&populate[lineItems]=true`,
      { headers, cache: 'no-store' }
    ),
  ])
  const invoicesJson = invoicesRes.ok
    ? ((await invoicesRes.json()) as StrapiList<Invoice>)
    : { data: [] }
  const ordersJson = ordersRes.ok
    ? ((await ordersRes.json()) as StrapiList<OnlineOrder>)
    : { data: [] }
  const invoices = invoicesJson.data ?? []
  const onlineOrders = ordersJson.data ?? []

  return (
    <div>
      <p className="font-[family-name:var(--font-geist-mono)] text-[15px] uppercase tracking-[0.18em] text-neutral-500">
        Espace client
      </p>
      <h1 className="mt-2 text-3xl font-semibold tracking-[0.01em] text-neutral-900 dark:text-white">
        Mes factures
      </h1>
      <p className="mt-2 text-sm text-neutral-500">
        Retrouvez ici vos factures de prestations et de commandes en ligne.
      </p>

      {invoices.length === 0 && onlineOrders.length === 0 ? (
        <div className="mt-12 text-center">
          <p className="text-neutral-500">Aucune facture pour le moment.</p>
        </div>
      ) : null}

      {invoices.length > 0 ? (
        <section className="mt-8">
          <h2 className="text-xl font-semibold text-neutral-900 dark:text-white">
            Prestations
          </h2>
          <ul className="mt-4 space-y-4">
            {invoices.map((invoice) => {
              const firstLine = invoice.lineItems?.[0]
              const otherCount = (invoice.lineItems?.length ?? 0) - 1
              const number =
                invoice.invoiceNumber ||
                `FAC-${invoice.documentId.slice(-8).toUpperCase()}`

              return (
                <li
                  key={invoice.documentId}
                  className="flex items-center gap-4 border border-neutral-200 bg-white p-4 shadow-sm dark:border-neutral-700 dark:bg-neutral-900"
                >
                  <div className="flex-1 min-w-0">
                    <p className="text-xl mb-2 font-semibold text-neutral-900 truncate dark:text-white">
                      {firstLine?.label ?? 'Prestation'}
                      {otherCount > 0 && (
                        <span className="ml-1.5 text-sm font-normal text-neutral-400">
                          +{otherCount} autre{otherCount > 1 ? 's' : ''}
                        </span>
                      )}
                    </p>
                    <p className="text-sm text-neutral-400">
                      {formatFrDate(invoice.invoiceDate || invoice.createdAt)}
                      {invoice.watchFile?.reference &&
                        ` · Dossier ${invoice.watchFile.reference}`}
                    </p>
                    <p className="mt-1 font-[family-name:var(--font-geist-mono)] text-sm text-neutral-400">
                      {number}
                    </p>
                  </div>

                  <div className="flex flex-col items-end gap-2 shrink-0">
                    <span
                      className={`inline-flex rounded-full px-2.5 py-0.5 text-sm font-medium ${STATUS_COLORS[invoice.invoice_status] ?? 'bg-stone-100 text-stone-600'}`}
                    >
                      {STATUS_LABELS[invoice.invoice_status] ??
                        invoice.invoice_status}
                    </span>
                    <p className="font-semibold text-lg text-neutral-900 dark:text-white">
                      {formatPrice(
                        Number(invoice.total) || 0,
                        normalizeCurrency(invoice.currency)
                      )}
                    </p>
                    <a
                      href={`/api/invoice/custom/${invoice.documentId}`}
                      className="font-[family-name:var(--font-geist-mono)] text-[11px] uppercase tracking-[0.1em] text-neutral-800 transition-colors hover:text-black dark:text-neutral-200 dark:hover:text-white"
                    >
                      ↓ Télécharger (PDF)
                    </a>
                  </div>
                </li>
              )
            })}
          </ul>
        </section>
      ) : null}

      {onlineOrders.length > 0 ? (
        <section className="mt-10">
          <h2 className="text-xl font-semibold text-neutral-900 dark:text-white">
            Commandes en ligne
          </h2>
          <ul className="mt-4 space-y-4">
            {onlineOrders.map((order) => {
              const firstItem = order.lineItems?.[0]
              const otherCount = (order.lineItems?.length ?? 0) - 1

              return (
                <li
                  key={order.documentId}
                  className="flex items-center gap-4 border border-neutral-200 bg-white p-4 shadow-sm dark:border-neutral-700 dark:bg-neutral-900"
                >
                  <div className="flex-1 min-w-0">
                    <p className="mb-2 truncate text-xl font-semibold text-neutral-900 dark:text-white">
                      {firstItem?.productName ?? 'Commande en ligne'}
                      {otherCount > 0 && (
                        <span className="ml-1.5 text-sm font-normal text-neutral-400">
                          +{otherCount} autre{otherCount > 1 ? 's' : ''}
                        </span>
                      )}
                    </p>
                    <p className="text-sm text-neutral-400">
                      {formatFrDate(order.createdAt)}
                    </p>
                    <p className="mt-1 font-[family-name:var(--font-geist-mono)] text-sm text-neutral-400">
                      #{order.documentId.slice(-8).toUpperCase()}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-2">
                    <p className="font-semibold text-lg text-neutral-900 dark:text-white">
                      {formatPrice(
                        Number(order.total) || 0,
                        normalizeCurrency(order.currency)
                      )}
                    </p>
                    <a
                      href={`/api/invoice/${order.documentId}`}
                      className="font-[family-name:var(--font-geist-mono)] text-[11px] uppercase tracking-[0.1em] text-neutral-800 transition-colors hover:text-black dark:text-neutral-200 dark:hover:text-white"
                    >
                      ↓ Télécharger (PDF)
                    </a>
                  </div>
                </li>
              )
            })}
          </ul>
        </section>
      ) : null}
    </div>
  )
}

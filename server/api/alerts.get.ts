import { and, asc, eq, isNull, lte, sql } from 'drizzle-orm'
import { setResponseHeader } from 'h3'
import { products, sales } from '../../src/db/schema'
import { useDrizzle } from '../utils/drizzle'
import { notDeleted } from '../utils/soft-delete'

export interface OperationalAlert {
  id: string
  category: 'stock' | 'afip'
  severity: 'error' | 'warning'
  title: string
  description: string
  to: string
}

export default defineEventHandler(async (event) => {
  setResponseHeader(event, 'Cache-Control', 'no-store')
  const db = useDrizzle()

  const [lowStockProducts, uncertainInvoices] = await Promise.all([
    db.select({
      id: products.id,
      name: products.name,
      stock: products.stock
    }).from(products)
      .where(and(
        notDeleted(products),
        isNull(products.archivedAt),
        eq(products.published, true),
        lte(products.stock, 5)
      ))
      .orderBy(asc(products.stock), asc(products.name))
      .limit(15),
    db.select({
      id: sales.id,
      customer: sales.customer,
      total: sales.totalPrice,
      date: sales.date
    }).from(sales)
      .where(and(
        notDeleted(sales),
        eq(sales.billingOutcomeUncertain, true),
        sql`${sales.cae} is null`
      ))
      .limit(10)
  ])

  const alerts: OperationalAlert[] = [
    ...uncertainInvoices.map(sale => ({
      id: `afip-${sale.id}`,
      category: 'afip' as const,
      severity: 'error' as const,
      title: `Factura #${sale.id} pendiente de conciliación`,
      description: `${sale.customer} (${sale.date}) quedó en estado incierto con ARCA.`,
      to: '/admin/facturas'
    })),
    ...lowStockProducts.map(product => ({
      id: `stock-${product.id}`,
      category: 'stock' as const,
      severity: product.stock <= 0 ? 'error' as const : 'warning' as const,
      title: product.name,
      description: product.stock <= 0
        ? 'Sin stock disponible (publicado)'
        : `Stock bajo: ${product.stock} ${product.stock === 1 ? 'unidad' : 'unidades'}`,
      to: '/dashboard/inventory/replenish'
    }))
  ]

  return {
    total: alerts.length,
    alerts
  }
})

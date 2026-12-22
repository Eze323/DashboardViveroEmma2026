import { eq } from 'drizzle-orm'
import { getQuery } from 'h3'
import { z } from 'zod'
import { sales } from '../../src/db/schema'
import { requireRole } from '../utils/auth'
import { useDrizzle } from '../utils/drizzle'

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}, 'La fecha debe ser válida y tener formato YYYY-MM-DD.')

const paymentMethods = ['cash', 'transfer', 'card', 'other'] as const
type PaymentMethod = typeof paymentMethods[number]

interface PaymentSummary {
  paymentMethod: PaymentMethod
  count: number
  total: number
  issuedTotal: number
  notInvoicedTotal: number
  errorTotal: number
}

function emptyPaymentSummary(paymentMethod: PaymentMethod): PaymentSummary {
  return { paymentMethod, count: 0, total: 0, issuedTotal: 0, notInvoicedTotal: 0, errorTotal: 0 }
}

export default defineEventHandler(async (event) => {
  requireRole(event, 'admin', 'encargado')
  const queryDate = getQuery(event).date
  const parsedDate = dateSchema.safeParse(queryDate)
  if (!parsedDate.success) {
    throw createError({ statusCode: 400, statusMessage: 'Indica una fecha válida con formato YYYY-MM-DD.' })
  }

  const rows = await useDrizzle().select({
    id: sales.id,
    status: sales.status,
    total: sales.totalPrice,
    paymentMethod: sales.paymentMethod,
    billingStatus: sales.billingStatus,
    billingOutcomeUncertain: sales.billingOutcomeUncertain,
    deletedAt: sales.deletedAt
  }).from(sales).where(eq(sales.date, parsedDate.data))

  const byMethod = new Map<PaymentMethod, PaymentSummary>(
    paymentMethods.map(method => [method, emptyPaymentSummary(method)])
  )
  const totals = {
    saleCount: 0,
    total: 0,
    issuedTotal: 0,
    notInvoicedTotal: 0,
    invoiceErrorCount: 0,
    invoiceUncertainCount: 0,
    cancelledCount: 0,
    cancelledTotal: 0,
    refundCount: 0,
    refundTotal: 0
  }

  for (const row of rows) {
    const total = Number(row.total)
    const status = row.status.trim().toLocaleLowerCase('es')
    if (status === 'cancelada' || status === 'anulada') {
      totals.cancelledCount += 1
      totals.cancelledTotal += total
      continue
    }
    if (status === 'devuelta' || status === 'reembolsada') {
      totals.refundCount += 1
      totals.refundTotal += total
      continue
    }
    if (row.deletedAt !== null || row.status !== 'Completada') continue

    const method = paymentMethods.includes(row.paymentMethod)
      ? row.paymentMethod
      : 'other'
    const paymentSummary = byMethod.get(method)
    if (!paymentSummary) continue

    totals.saleCount += 1
    totals.total += total
    paymentSummary.count += 1
    paymentSummary.total += total

    if (row.billingStatus === 'issued') {
      totals.issuedTotal += total
      paymentSummary.issuedTotal += total
    } else {
      totals.notInvoicedTotal += total
      paymentSummary.notInvoicedTotal += total
    }
    if (row.billingStatus === 'error') {
      totals.invoiceErrorCount += 1
      paymentSummary.errorTotal += total
    }
    if (row.billingOutcomeUncertain) totals.invoiceUncertainCount += 1
  }

  const roundMoney = (amount: number) => Math.round((amount + Number.EPSILON) * 100) / 100
  return {
    date: parsedDate.data,
    byPaymentMethod: [...byMethod.values()].filter(summary => summary.count > 0).map(summary => ({
      ...summary,
      total: roundMoney(summary.total),
      issuedTotal: roundMoney(summary.issuedTotal),
      notInvoicedTotal: roundMoney(summary.notInvoicedTotal),
      errorTotal: roundMoney(summary.errorTotal)
    })),
    totals: {
      ...totals,
      total: roundMoney(totals.total),
      issuedTotal: roundMoney(totals.issuedTotal),
      notInvoicedTotal: roundMoney(totals.notInvoicedTotal),
      cancelledTotal: roundMoney(totals.cancelledTotal),
      refundTotal: roundMoney(totals.refundTotal)
    }
  }
})

import { and, eq, sql } from 'drizzle-orm'
import { getRouterParam, readBody } from 'h3'
import { z } from 'zod'
import { customers, products, saleItems, sales } from '../../../../src/db/schema'
import { logAuditEvent } from '../../../utils/audit'
import { requireRole } from '../../../utils/auth'
import { getAfipSettings, prepareAfipVoucher } from '../../../utils/afip'
import { useDrizzle } from '../../../utils/drizzle'
import { parsePositiveId } from '../../../utils/management'
import { notDeleted } from '../../../utils/soft-delete'

const reconcileSchema = z.object({
  action: z.enum(['query_arca', 'reset_unbilled']).default('query_arca')
})

interface ArcaVoucherInfo {
  CodAutorizacion?: string
  FchVto?: string
  CbteFch?: string | number
  ImpTotal?: number
  DocNro?: number
  DocTipo?: number
}

function normalizeArcaDate(value: string | number | undefined, fallback: string): string {
  const digits = String(value ?? '').replace(/\D/g, '')
  if (digits.length === 8) {
    return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`
  }
  return fallback
}

export default defineEventHandler(async (event) => {
  requireRole(event, 'admin', 'encargado')
  const id = parsePositiveId(getRouterParam(event, 'id'))
  const body = reconcileSchema.parse(await readBody(event).catch(() => ({})))
  const db = useDrizzle()

  const [sale] = await db.select({
    id: sales.id,
    customerId: sales.customerId,
    customer: sales.customer,
    customerTaxId: sql<string | null>`coalesce(${customers.taxId}, ${sales.docNumber})`,
    customerIvaCondition: sql<string | null>`coalesce(${customers.ivaCondition}, ${sales.customerIvaCondition})`,
    customerFiscalAddress: sql<string | null>`coalesce(${customers.fiscalAddress}, ${customers.address}, ${sales.customerFiscalAddress})`,
    total: sales.totalPrice,
    status: sales.status,
    cae: sales.cae,
    billingStatus: sales.billingStatus,
    billingOutcomeUncertain: sales.billingOutcomeUncertain
  }).from(sales).leftJoin(customers, eq(sales.customerId, customers.id))
    .where(and(eq(sales.id, id), notDeleted(sales))).limit(1)

  if (!sale) {
    throw createError({ statusCode: 404, statusMessage: 'Venta no encontrada o eliminada.' })
  }
  if (sale.cae || sale.billingStatus === 'issued') {
    throw createError({ statusCode: 409, statusMessage: 'Esta venta ya posee un comprobante autorizado.' })
  }
  if (sale.billingStatus !== 'error' || !sale.billingOutcomeUncertain) {
    throw createError({ statusCode: 409, statusMessage: 'Solo se pueden conciliar errores de facturación con resultado incierto.' })
  }

  if (body.action === 'reset_unbilled') {
    await db.transaction(async (tx) => {
      await tx.update(sales).set({
        billingStatus: 'not_invoiced',
        billingError: null,
        billingOutcomeUncertain: false,
        updatedAt: new Date()
      }).where(and(
        eq(sales.id, id),
        eq(sales.billingStatus, 'error'),
        eq(sales.billingOutcomeUncertain, true)
      ))
      await logAuditEvent(event, {
        action: 'INVOICE_RESET_UNBILLED',
        entity: 'sales',
        entityId: String(id),
        details: { previousStatus: sale.billingStatus }
      }, tx)
    })

    return {
      success: true,
      reconciled: false,
      billingStatus: 'not_invoiced' as const,
      message: 'La venta quedó habilitada nuevamente para facturar.'
    }
  }

  const settings = getAfipSettings()
  const items = await db.select({
    id: saleItems.id,
    name: products.name,
    size: saleItems.potSize,
    quantity: saleItems.quantity,
    unitPrice: saleItems.unitPrice
  }).from(saleItems).innerJoin(products, eq(saleItems.productId, products.id))
    .where(and(eq(saleItems.saleId, id), notDeleted(saleItems)))

  const voucher = prepareAfipVoucher(settings, {
    recipient: {
      name: sale.customer,
      taxId: sale.customerTaxId?.replace(/\D/g, '') || null,
      ivaCondition: sale.customerIvaCondition
    },
    totalAmount: Number(sale.total),
    lines: items.map(item => ({
      description: `${item.name}${item.size ? ` · Maceta ${item.size}` : ''}`,
      quantity: item.quantity,
      grossAmount: item.quantity * Number(item.unitPrice)
    }))
  })

  const lastVoucher = Number(await settings.client.ElectronicBilling.getLastVoucher(
    voucher.pointOfSale,
    voucher.voucherType
  ))
  if (!Number.isSafeInteger(lastVoucher) || lastVoucher <= 0) {
    return {
      success: true,
      reconciled: false,
      billingStatus: 'error' as const,
      uncertain: true,
      lastVoucherNumber: 0,
      message: 'ARCA no registra comprobantes previos para ese punto de venta.'
    }
  }

  const [alreadyRecorded] = await db.select({ id: sales.id })
    .from(sales)
    .where(and(
      eq(sales.pointOfSale, voucher.pointOfSale),
      eq(sales.invoiceType, voucher.voucherType),
      eq(sales.invoiceNumber, lastVoucher)
    )).limit(1)

  if (alreadyRecorded) {
    return {
      success: true,
      reconciled: false,
      billingStatus: 'error' as const,
      uncertain: true,
      lastVoucherNumber: lastVoucher,
      message: `El último comprobante en ARCA (${lastVoucher}) ya corresponde a la venta #${alreadyRecorded.id}. Si verificaste en ARCA que esta venta no salió, podés liberarla para reintentar.`
    }
  }

  const info = await settings.client.ElectronicBilling.getVoucherInfo(
    lastVoucher,
    voucher.pointOfSale,
    voucher.voucherType
  ) as ArcaVoucherInfo | null

  const matchesTotal = info?.ImpTotal !== undefined && Math.abs(Number(info.ImpTotal) - voucher.totalAmount) < 0.01
  const matchesDoc = info?.DocNro !== undefined && Number(info.DocNro) === voucher.docNumber
  const cae = info?.CodAutorizacion?.trim()

  if (!info || !cae || !matchesTotal || !matchesDoc) {
    return {
      success: true,
      reconciled: false,
      billingStatus: 'error' as const,
      uncertain: true,
      lastVoucherNumber: lastVoucher,
      message: `El último comprobante en ARCA (${lastVoucher}) no coincide con el importe o documento de esta venta. Verificá manualmente antes de liberar.`
    }
  }

  const invoiceDate = normalizeArcaDate(info.CbteFch, voucher.issueDate)
  const caeExpiration = normalizeArcaDate(info.FchVto, voucher.issueDate)

  await db.transaction(async (tx) => {
    await tx.update(sales).set({
      invoiceType: voucher.voucherType,
      pointOfSale: voucher.pointOfSale,
      invoiceNumber: lastVoucher,
      invoiceDate,
      customerFiscalAddress: sale.customerFiscalAddress,
      customerIvaCondition: sale.customerIvaCondition ?? 'Consumidor Final',
      docType: voucher.docType,
      docNumber: String(voucher.docNumber),
      netAmount: voucher.netAmount.toFixed(2),
      vatAmount: voucher.vatAmount.toFixed(2),
      cae,
      caeExpiration,
      billingStatus: 'issued',
      billingError: null,
      billingOutcomeUncertain: false,
      updatedAt: new Date()
    }).where(eq(sales.id, id))

    for (const [index, item] of items.entries()) {
      const line = voucher.lines[index]
      if (!line) continue
      await tx.update(saleItems).set({
        invoiceNetAmount: line.netAmount.toFixed(2),
        invoiceVatAmount: line.vatAmount.toFixed(2)
      }).where(eq(saleItems.id, item.id))
    }

    await logAuditEvent(event, {
      action: 'INVOICE_RECONCILED',
      entity: 'sales',
      entityId: String(id),
      details: {
        invoiceType: voucher.voucherType,
        pointOfSale: voucher.pointOfSale,
        invoiceNumber: lastVoucher,
        cae,
        caeExpiration
      }
    }, tx)
  })

  return {
    success: true,
    reconciled: true,
    billingStatus: 'issued' as const,
    uncertain: false,
    invoiceNumber: lastVoucher,
    cae,
    caeExpiration,
    message: `Comprobante ${lastVoucher} conciliado con CAE ${cae}.`
  }
})

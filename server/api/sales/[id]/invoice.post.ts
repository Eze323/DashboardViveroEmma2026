import { and, eq, isNull, sql } from 'drizzle-orm'
import { getRouterParam } from 'h3'
import { customers, products, saleItems, sales } from '../../../../src/db/schema'
import { requireRole } from '../../../utils/auth'
import { logAuditEvent } from '../../../utils/audit'
import { useDrizzle } from '../../../utils/drizzle'
import { getAfipSettings, getAfipVatRateId, prepareAfipVoucher } from '../../../utils/afip'
import { parsePositiveId } from '../../../utils/management'
import { notDeleted } from '../../../utils/soft-delete'

function requireRow<T>(row: T | undefined): T {
  if (!row) throw createError({ statusCode: 404, statusMessage: 'Venta no encontrada o eliminada.' })
  return row
}

export default defineEventHandler(async (event) => {
  requireRole(event, 'admin', 'encargado')
  const id = parsePositiveId(getRouterParam(event, 'id'))
  const settings = getAfipSettings()
  const db = useDrizzle()

  const sale = requireRow((await db.select({
    id: sales.id,
    customerId: sales.customerId,
    customer: sales.customer,
    customerTaxId: sql<string | null>`coalesce(${customers.taxId}, ${sales.docNumber})`,
    customerIvaCondition: sql<string | null>`coalesce(${customers.ivaCondition}, ${sales.customerIvaCondition})`,
    customerFiscalAddress: sql<string | null>`coalesce(${customers.fiscalAddress}, ${customers.address}, ${sales.customerFiscalAddress})`,
    total: sales.totalPrice,
    status: sales.status,
    cae: sales.cae,
    billingStatus: sales.billingStatus
  }).from(sales).leftJoin(customers, eq(sales.customerId, customers.id))
    .where(and(eq(sales.id, id), notDeleted(sales))).limit(1))[0])

  if (sale.status !== 'Completada') {
    throw createError({ statusCode: 409, statusMessage: 'Solo se pueden facturar ventas completadas.' })
  }
  if (sale.cae || sale.billingStatus === 'billed') {
    throw createError({ statusCode: 409, statusMessage: 'Esta venta ya tiene un comprobante fiscal autorizado.' })
  }

  const items = await db.select({
    id: saleItems.id,
    name: products.name,
    size: saleItems.potSize,
    quantity: saleItems.quantity,
    unitPrice: saleItems.unitPrice
  }).from(saleItems).innerJoin(products, eq(saleItems.productId, products.id))
    .where(and(eq(saleItems.saleId, id), notDeleted(saleItems)))
  if (!items.length) throw createError({ statusCode: 409, statusMessage: 'La venta no tiene artículos facturables.' })

  const docDigits = sale.customerTaxId?.replace(/\D/g, '') || null
  if ((sale.customerId !== null || docDigits) && !sale.customerIvaCondition) {
    throw createError({ statusCode: 400, statusMessage: 'Completa la condición frente al IVA del cliente antes de emitir la factura.' })
  }
  if (sale.customerIvaCondition && !sale.customerIvaCondition.toLowerCase().includes('consumidor final') && !docDigits) {
    throw createError({ statusCode: 400, statusMessage: 'Completa el CUIT o DNI del cliente antes de emitir la factura.' })
  }
  const voucher = prepareAfipVoucher(settings, {
    recipient: {
      name: sale.customer,
      taxId: docDigits,
      ivaCondition: sale.customerIvaCondition
    },
    totalAmount: Number(sale.total),
    lines: items.map(item => ({
      description: `${item.name}${item.size ? ` · Maceta ${item.size}` : ''}`,
      quantity: item.quantity,
      grossAmount: item.quantity * Number(item.unitPrice)
    }))
  })

  const [claimed] = await db.update(sales).set({ billingStatus: 'processing', updatedAt: new Date() })
    .where(and(
      eq(sales.id, id),
      isNull(sales.cae),
      sql`coalesce(${sales.billingStatus}, 'unbilled') = 'unbilled'`
    )).returning({ id: sales.id })
  if (!claimed) {
    throw createError({ statusCode: 409, statusMessage: 'La venta ya se está facturando o requiere conciliación manual en ARCA.' })
  }

  let authorization: { CAE?: string, CAEFchVto?: string, voucherNumber?: number }
  try {
    authorization = await settings.client.ElectronicBilling.createNextVoucher({
      CantReg: 1,
      PtoVta: voucher.pointOfSale,
      CbteTipo: voucher.voucherType,
      Concepto: 1,
      DocTipo: voucher.docType,
      DocNro: voucher.docNumber,
      CbteFch: Number(voucher.issueDate.replace(/-/g, '')),
      ImpTotal: voucher.totalAmount,
      ImpTotConc: 0,
      ImpNeto: voucher.netAmount,
      ImpOpEx: 0,
      ImpIVA: voucher.vatAmount,
      ImpTrib: 0,
      MonId: 'PES',
      MonCotiz: 1,
      CondicionIVAReceptorId: voucher.recipientIvaConditionId,
      ...(voucher.voucherType === 6 && voucher.vatAmount > 0
        ? { Iva: [{
            Id: getAfipVatRateId(voucher.vatRate),
            BaseImp: voucher.netAmount,
            Importe: voucher.vatAmount
          }] }
        : {})
    }) as { CAE?: string, CAEFchVto?: string, voucherNumber?: number }
  } catch (error) {
    console.error('No se pudo confirmar la respuesta de ARCA para la venta:', id, error)
    await db.update(sales).set({ billingStatus: 'unknown', updatedAt: new Date() }).where(eq(sales.id, id))
    await logAuditEvent(event, {
      action: 'INVOICE_UNCERTAIN',
      entity: 'sales',
      entityId: String(id),
      details: {
        voucherType: voucher.voucherType,
        pointOfSale: voucher.pointOfSale,
        errorMessage: error instanceof Error ? error.message : 'Error desconocido de ARCA'
      }
    })
    throw createError({ statusCode: 502, statusMessage: 'ARCA no confirmó el resultado. La venta quedó bloqueada para evitar duplicados; verificá el punto de venta antes de reintentar.' })
  }

  const cae = authorization.CAE
  const caeExpiration = authorization.CAEFchVto
  const voucherNumber = authorization.voucherNumber
  if (!cae || !caeExpiration || !voucherNumber) {
    await db.update(sales).set({ billingStatus: 'unknown', updatedAt: new Date() }).where(eq(sales.id, id))
    await logAuditEvent(event, {
      action: 'INVOICE_UNCERTAIN',
      entity: 'sales',
      entityId: String(id),
      details: {
        voucherType: voucher.voucherType,
        pointOfSale: voucher.pointOfSale,
        reason: 'Respuesta incompleta de ARCA'
      }
    })
    throw createError({ statusCode: 502, statusMessage: 'ARCA respondió sin los datos de autorización esperados. La venta requiere conciliación manual.' })
  }

  await db.transaction(async (tx) => {
    await tx.update(sales).set({
      invoiceType: voucher.voucherType,
      pointOfSale: voucher.pointOfSale,
      invoiceNumber: voucherNumber,
      invoiceDate: voucher.issueDate,
      customerFiscalAddress: sale.customerFiscalAddress,
      customerIvaCondition: sale.customerIvaCondition ?? 'Consumidor Final',
      docType: voucher.docType,
      docNumber: String(voucher.docNumber),
      netAmount: voucher.netAmount.toFixed(2),
      vatAmount: voucher.vatAmount.toFixed(2),
      cae,
      caeExpiration,
      billingStatus: 'billed',
      updatedAt: new Date()
    }).where(eq(sales.id, id))

    for (const [index, item] of items.entries()) {
      const line = voucher.lines[index]
      if (!line) throw new Error('Falta el desglose fiscal del artículo autorizado.')
      await tx.update(saleItems).set({
        invoiceNetAmount: line.netAmount.toFixed(2),
        invoiceVatAmount: line.vatAmount.toFixed(2)
      }).where(eq(saleItems.id, item.id))
    }

    await logAuditEvent(event, {
      action: 'INVOICE_AUTHORIZED',
      entity: 'sales',
      entityId: String(id),
      details: {
        invoiceType: voucher.voucherType,
        pointOfSale: voucher.pointOfSale,
        invoiceNumber: voucherNumber,
        cae,
        caeExpiration,
        totalAmount: voucher.totalAmount
      }
    }, tx)
  })

  return {
    success: true,
    data: {
      id: String(id),
      invoiceType: voucher.voucherType,
      pointOfSale: voucher.pointOfSale,
      invoiceNumber: voucherNumber,
      invoiceDate: voucher.issueDate,
      cae,
      caeExpiration
    }
  }
})

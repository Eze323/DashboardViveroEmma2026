import { and, eq, sql } from 'drizzle-orm'
import { getRouterParam } from 'h3'
import { customers, products, saleItems, sales } from '../../../../../src/db/schema'
import { useDrizzle } from '../../../../utils/drizzle'
import { getServerEnvironment } from '../../../../utils/server-environment'
import { createAfipQrUrl } from '../../../../utils/afip'
import { managementSections, parsePositiveId } from '../../../../utils/management'
import { notDeleted } from '../../../../utils/soft-delete'

export default defineEventHandler(async (event) => {
  const section = getRouterParam(event, 'section') ?? ''
  if (section !== 'ventas' && section !== 'facturas') {
    throw createError({ statusCode: 404, statusMessage: 'No existe un comprobante para esta sección.' })
  }

  const id = parsePositiveId(getRouterParam(event, 'id'))
  if (!managementSections.includes(section as typeof managementSections[number])) {
    throw createError({ statusCode: 404, statusMessage: 'La sección solicitada no existe.' })
  }
  const db = useDrizzle()
  const [sale] = await db.select({
    id: sales.id,
    date: sales.date,
    time: sales.time,
    customer: sales.customer,
    email: sales.email,
    seller: sales.seller,
    total: sales.totalPrice,
    status: sales.status,
    paymentMethod: sales.paymentMethod,
    invoiceType: sales.invoiceType,
    pointOfSale: sales.pointOfSale,
    invoiceNumber: sales.invoiceNumber,
    invoiceDate: sales.invoiceDate,
    docType: sales.docType,
    docNumber: sales.docNumber,
    netAmount: sales.netAmount,
    vatAmount: sales.vatAmount,
    cae: sales.cae,
    caeExpiration: sales.caeExpiration,
    billingStatus: sales.billingStatus,
    customerAddress: sql<string | null>`coalesce(${sales.customerFiscalAddress}, ${customers.fiscalAddress}, ${customers.address})`,
    customerTaxId: customers.taxId,
    customerIvaCondition: sales.customerIvaCondition
  }).from(sales).leftJoin(customers, eq(sales.customerId, customers.id))
    .where(and(eq(sales.id, id), notDeleted(sales))).limit(1)

  if (!sale) throw createError({ statusCode: 404, statusMessage: 'Venta no encontrada o eliminada.' })

  const items = await db.select({
    productId: saleItems.productId,
    name: sql<string>`coalesce(${products.name}, 'Producto')`,
    size: saleItems.potSize,
    quantity: saleItems.quantity,
    price: saleItems.unitPrice,
    invoiceNetAmount: saleItems.invoiceNetAmount,
    invoiceVatAmount: saleItems.invoiceVatAmount,
    subtotal: sql<number>`${saleItems.quantity} * ${saleItems.unitPrice}`
  }).from(saleItems).leftJoin(products, eq(saleItems.productId, products.id))
    .where(and(eq(saleItems.saleId, id), notDeleted(saleItems)))

  const isFiscal = Boolean(sale.cae)
  if (isFiscal && (!sale.invoiceNumber || !sale.invoiceDate || !sale.pointOfSale || !sale.invoiceType)) {
    throw createError({ statusCode: 500, statusMessage: 'El comprobante fiscal tiene datos incompletos y no se puede imprimir.' })
  }
  if (isFiscal && items.some(item => item.invoiceNetAmount === null || item.invoiceVatAmount === null)) {
    throw createError({ statusCode: 500, statusMessage: 'El desglose fiscal del comprobante está incompleto y no se puede imprimir.' })
  }
  const environment = getServerEnvironment()
  const issuerCuit = Number(environment.AFIP_CUIT?.replace(/\D/g, ''))
  if (isFiscal && (!Number.isSafeInteger(issuerCuit) || String(issuerCuit).length !== 11)) {
    throw createError({ statusCode: 503, statusMessage: 'AFIP_CUIT no está configurado correctamente para imprimir el QR fiscal.' })
  }
  const qrUrl = isFiscal
    ? createAfipQrUrl({
        issueDate: sale.invoiceDate!,
        issuerCuit,
        pointOfSale: sale.pointOfSale!,
        voucherType: sale.invoiceType ?? 0,
        voucherNumber: Number(sale.invoiceNumber),
        totalAmount: Number(sale.total),
        docType: sale.docType ?? 99,
        docNumber: Number(sale.docNumber ?? 0),
        cae: sale.cae!
      })
    : ''

  return {
    nonFiscal: !isFiscal,
    id: String(sale.id),
    date: sale.date,
    invoiceDate: sale.invoiceDate,
    time: sale.time,
    customer: sale.customer,
    email: sale.email ?? '',
    address: sale.customerAddress ?? '',
    taxId: sale.docType === 99 ? '' : sale.docNumber ?? sale.customerTaxId ?? '',
    ivaCondition: sale.customerIvaCondition ?? 'Consumidor Final',
    seller: sale.seller,
    total: Number(sale.total),
    status: sale.status,
    paymentMethod: sale.paymentMethod,
    invoiceType: sale.invoiceType ?? 99,
    invoiceNumber: sale.invoiceNumber === null ? '' : String(sale.invoiceNumber),
    pointOfSale: sale.pointOfSale,
    netAmount: sale.netAmount === null ? null : Number(sale.netAmount),
    vatAmount: sale.vatAmount === null ? null : Number(sale.vatAmount),
    cae: sale.cae ?? '',
    caeExpiration: sale.caeExpiration ?? '',
    qrUrl,
    issuer: {
      cuit: environment.AFIP_CUIT?.replace(/\D/g, '') ?? '',
      name: environment.AFIP_ISSUER_NAME ?? '',
      address: environment.AFIP_ISSUER_ADDRESS ?? '',
      ivaCondition: environment.AFIP_ISSUER_IVA_LABEL ?? '',
      grossIncome: environment.AFIP_ISSUER_GROSS_INCOME ?? '',
      activityStartDate: environment.AFIP_ACTIVITY_START_DATE ?? ''
    },
    items: items.map(item => ({
      productId: item.productId,
      name: item.name,
      size: item.size ?? '',
      quantity: item.quantity,
      price: isFiscal ? Number(item.invoiceNetAmount) / item.quantity : Number(item.price),
      subtotal: isFiscal ? Number(item.invoiceNetAmount) : Number(item.subtotal),
      vatAmount: isFiscal ? Number(item.invoiceVatAmount) : 0
    }))
  }
})

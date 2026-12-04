import Afip from '@afipsdk/afip.js'
import { createError } from 'h3'
import { getServerEnvironment } from './server-environment'

export type AfipIssuerCondition = 'monotributo' | 'responsable_inscripto'

export interface AfipLine {
  description: string
  quantity: number
  grossAmount: number
}

export interface AfipRecipient {
  name: string
  taxId: string | null
  ivaCondition: string | null
}

export interface AfipVoucherLine extends AfipLine {
  netAmount: number
  vatAmount: number
}

export interface AfipVoucherInput {
  recipient: AfipRecipient
  lines: AfipLine[]
  totalAmount: number
}

export interface AfipVoucherRequest {
  voucherType: 6 | 11
  pointOfSale: number
  issueDate: string
  docType: number
  docNumber: number
  recipientIvaConditionId: number
  totalAmount: number
  netAmount: number
  vatAmount: number
  vatRate: number
  lines: AfipVoucherLine[]
}

export interface AfipSettings {
  cuit: number
  production: boolean
  issuerCondition: AfipIssuerCondition
  pointOfSale: number
  vatRate: number
  issuerName: string
  issuerAddress: string
  issuerIvaCondition: string
  issuerGrossIncome: string
  activityStartDate: string
  client: InstanceType<typeof Afip>
}

const vatRates = new Map<number, number>([
  [2.5, 9],
  [5, 8],
  [10.5, 4],
  [21, 5],
  [27, 6]
])

function required(environment: Record<string, string | undefined>, name: string): string {
  const value = environment[name]?.trim()
  if (!value) throw createError({ statusCode: 503, statusMessage: `Falta configurar ${name} para emitir facturas.` })
  return value
}

function parsePositiveInteger(value: string, name: string): number {
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw createError({ statusCode: 503, statusMessage: `${name} debe ser un entero positivo.` })
  }
  return parsed
}

export function getAfipVatRateId(rate: number): number {
  const id = vatRates.get(rate)
  if (id === undefined) throw createError({ statusCode: 503, statusMessage: 'La alícuota de IVA configurada no está soportada.' })
  return id
}

export function getAfipSettings(): AfipSettings {
  const environment = getServerEnvironment()
  const cuit = parsePositiveInteger(required(environment, 'AFIP_CUIT').replace(/\D/g, ''), 'AFIP_CUIT')
  if (String(cuit).length !== 11) {
    throw createError({ statusCode: 503, statusMessage: 'AFIP_CUIT debe contener 11 dígitos.' })
  }

  const productionValue = required(environment, 'AFIP_PRODUCTION').toLowerCase()
  if (productionValue !== 'true' && productionValue !== 'false') {
    throw createError({ statusCode: 503, statusMessage: 'AFIP_PRODUCTION debe ser true o false.' })
  }

  const issuerCondition = required(environment, 'AFIP_ISSUER_IVA_CONDITION')
  if (issuerCondition !== 'monotributo' && issuerCondition !== 'responsable_inscripto') {
    throw createError({ statusCode: 503, statusMessage: 'AFIP_ISSUER_IVA_CONDITION debe ser monotributo o responsable_inscripto.' })
  }

  const cert = environment.AFIP_CERT?.trim()
  const key = environment.AFIP_KEY?.trim()
  if (Boolean(cert) !== Boolean(key)) {
    throw createError({ statusCode: 503, statusMessage: 'AFIP_CERT y AFIP_KEY deben configurarse juntos.' })
  }
  if (productionValue === 'true' && (!cert || !key)) {
    throw createError({ statusCode: 503, statusMessage: 'AFIP_CERT y AFIP_KEY son obligatorios en producción.' })
  }

  const vatRate = issuerCondition === 'responsable_inscripto'
    ? Number(required(environment, 'AFIP_VAT_RATE'))
    : 0
  if (issuerCondition === 'responsable_inscripto' && !vatRates.has(vatRate)) {
    throw createError({ statusCode: 503, statusMessage: 'AFIP_VAT_RATE debe ser 2.5, 5, 10.5, 21 o 27.' })
  }

  const client = new Afip({
    CUIT: cuit,
    access_token: required(environment, 'AFIP_ACCESS_TOKEN'),
    production: productionValue === 'true',
    ...(cert && key ? { cert, key } : {})
  })

  return {
    cuit,
    production: productionValue === 'true',
    issuerCondition,
    pointOfSale: parsePositiveInteger(required(environment, 'AFIP_POINT_OF_SALE'), 'AFIP_POINT_OF_SALE'),
    vatRate,
    issuerName: required(environment, 'AFIP_ISSUER_NAME'),
    issuerAddress: required(environment, 'AFIP_ISSUER_ADDRESS'),
    issuerIvaCondition: required(environment, 'AFIP_ISSUER_IVA_LABEL'),
    issuerGrossIncome: required(environment, 'AFIP_ISSUER_GROSS_INCOME'),
    activityStartDate: required(environment, 'AFIP_ACTIVITY_START_DATE'),
    client
  }
}

function amountInCents(amount: number): number {
  return Math.round((amount + Number.EPSILON) * 100)
}

function recipientConditionId(condition: string | null): number {
  const normalized = condition?.trim().toLowerCase() ?? ''
  if (!normalized || normalized.includes('consumidor final')) return 5
  if (normalized.includes('responsable inscripto')) return 1
  if (normalized.includes('monotributo social')) return 13
  if (normalized.includes('trabajador independiente promovido')) return 16
  if (normalized.includes('monotributista') || normalized === 'monotributo') return 6
  if (normalized.includes('exento')) return 4
  if (normalized.includes('no categorizado')) return 7
  if (normalized.includes('proveedor del exterior')) return 8
  if (normalized.includes('cliente del exterior')) return 9
  if (normalized.includes('liberado')) return 10
  if (normalized.includes('no alcanzado')) return 15
  throw createError({ statusCode: 400, statusMessage: 'La condición de IVA del cliente no es reconocida por ARCA.' })
}

function recipientDocument(recipient: AfipRecipient): { docType: number, docNumber: number } {
  const digits = recipient.taxId?.replace(/\D/g, '') ?? ''
  if (!digits) return { docType: 99, docNumber: 0 }
  if (digits.length === 11) return { docType: 80, docNumber: Number(digits) }
  if (digits.length >= 7 && digits.length <= 8) return { docType: 96, docNumber: Number(digits) }
  throw createError({ statusCode: 400, statusMessage: 'El CUIT o DNI del cliente no tiene un formato válido para facturar.' })
}

export function prepareAfipVoucher(settings: AfipSettings, input: AfipVoucherInput): AfipVoucherRequest {
  const recipientIvaConditionId = recipientConditionId(input.recipient.ivaCondition)
  const { docType, docNumber } = recipientDocument(input.recipient)
  const voucherType = settings.issuerCondition === 'monotributo' ? 11 : 6

  if (voucherType === 6 && recipientIvaConditionId === 1) {
    throw createError({ statusCode: 400, statusMessage: 'Un receptor responsable inscripto requiere Factura A, que todavía no está habilitada.' })
  }

  const lines = input.lines.map((line) => {
    const grossCents = amountInCents(line.grossAmount)
    const netCents = voucherType === 11
      ? grossCents
      : Math.round(grossCents / (1 + settings.vatRate / 100))
    return {
      ...line,
      grossCents,
      netCents
    }
  })

  const totalCents = amountInCents(input.totalAmount)
  if (voucherType === 6 && lines.length > 0) {
    const expectedNetCents = Math.round(totalCents / (1 + settings.vatRate / 100))
    const currentNetCents = lines.reduce((sum, line) => sum + line.netCents, 0)
    const diff = expectedNetCents - currentNetCents
    if (diff !== 0) {
      let targetIndex = 0
      for (let i = 1; i < lines.length; i++) {
        if (lines[i]!.grossCents > lines[targetIndex]!.grossCents) targetIndex = i
      }
      lines[targetIndex]!.netCents += diff
    }
  }

  const formattedLines: AfipVoucherLine[] = lines.map(line => ({
    description: line.description,
    quantity: line.quantity,
    grossAmount: line.grossAmount,
    netAmount: line.netCents / 100,
    vatAmount: (line.grossCents - line.netCents) / 100
  }))

  const netCents = formattedLines.reduce((sum, line) => sum + amountInCents(line.netAmount), 0)
  const vatCents = formattedLines.reduce((sum, line) => sum + amountInCents(line.vatAmount), 0)
  if (netCents + vatCents !== totalCents) {
    throw createError({ statusCode: 400, statusMessage: 'Los importes de las líneas no coinciden con el total de la venta.' })
  }

  const issueDateParts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date())
  const issueDate = `${issueDateParts.find(part => part.type === 'year')?.value}-${issueDateParts.find(part => part.type === 'month')?.value}-${issueDateParts.find(part => part.type === 'day')?.value}`

  return {
    voucherType,
    pointOfSale: settings.pointOfSale,
    issueDate,
    docType,
    docNumber,
    recipientIvaConditionId,
    totalAmount: totalCents / 100,
    netAmount: netCents / 100,
    vatAmount: vatCents / 100,
    vatRate: settings.vatRate,
    lines: formattedLines
  }
}

export function createAfipQrUrl(input: {
  issueDate: string
  issuerCuit: number
  pointOfSale: number
  voucherType: number
  voucherNumber: number
  totalAmount: number
  docType: number
  docNumber: number
  cae: string
}): string {
  const payload = {
    ver: 1,
    fecha: input.issueDate,
    cuit: input.issuerCuit,
    ptoVta: input.pointOfSale,
    tipoCmp: input.voucherType,
    nroCmp: input.voucherNumber,
    importe: input.totalAmount,
    moneda: 'PES',
    ctz: 1,
    tipoDocRec: input.docType,
    nroDocRec: input.docNumber,
    tipoCodAut: 'E',
    codAut: input.cae
  }
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64')
  return `https://www.afip.gob.ar/fe/qr/?p=${encodeURIComponent(encoded)}`
}

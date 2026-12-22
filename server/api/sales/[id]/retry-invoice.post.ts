import { issueSaleInvoice } from './invoice.post'

export default defineEventHandler(event => issueSaleInvoice(event, true))

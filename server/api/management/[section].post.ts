import { and, eq, sql } from 'drizzle-orm'
import { getRouterParam, readBody } from 'h3'
import { z } from 'zod'
import { hash } from 'bcryptjs'
import { categories, customers, locations, plantPotPrices, products, purchases, saleItems, sales, stockMovements, supplierPrices, suppliers, users, zones } from '../../../src/db/schema'
import { useDrizzle } from '../../utils/drizzle'
import { requireSectionAccess } from '../../utils/auth'
import { logAuditEvent } from '../../utils/audit'
import { isUniqueConstraintError, managementSections } from '../../utils/management'
import { invalidateManagementCategoriesCache } from '../../utils/management-cache'
import { priceSaleLines } from '../../utils/sale-pricing'
import { applyStockDelta } from '../../utils/stock-movements'
import { isValidHttpsImageUrl } from '../../utils/image-url'

const positiveId = z.coerce.number().int().positive().safe()
const money = z.coerce.number().finite().min(0).max(99999999.99)
const optionalText = z.string().trim().max(500).optional().nullable()
const optionalHttpsUrl = z.union([
  z.string().trim().max(255).refine(isValidHttpsImageUrl, 'Ingresa una URL HTTPS válida para la imagen.'),
  z.literal('')
]).optional().nullable()
const productInput = z.object({
  nombre: z.string().trim().min(1).max(255),
  categoryId: positiveId,
  descripcion: optionalText,
  precioCompra: money,
  precio: money,
  stock: z.coerce.number().int().min(0).max(100000000),
  potSize: z.string().trim().max(50).optional().nullable(),
  imageUrl: optionalHttpsUrl,
  estado: z.enum(['Publicado', 'Borrador']).default('Publicado')
})
const customerInput = z.object({
  nombre: z.string().trim().min(1).max(255),
  email: z.union([z.string().trim().email().max(255), z.literal('')]).optional(),
  telefono: z.string().trim().max(20).optional(),
  localidad: z.string().trim().max(500).optional(),
  taxId: z.string().trim().max(20).optional(),
  ivaCondition: z.string().trim().max(50).optional(),
  fiscalAddress: z.string().trim().max(10000).optional()
})
const supplierInput = z.object({ nombre: z.string().trim().min(1).max(255) })
const purchaseInput = z.object({
  productoId: positiveId,
  proveedorId: positiveId,
  cantidad: z.coerce.number().int().positive().max(100000000),
  precio: money,
  fecha: z.string().datetime({ offset: true })
})
const supplierPriceInput = z.object({
  productoId: positiveId,
  proveedorId: positiveId,
  precio: money,
  desde: z.string().datetime({ offset: true }).optional().or(z.literal('')),
  hasta: z.string().datetime({ offset: true }).optional().or(z.literal(''))
})
const plantPriceInput = z.object({
  productoId: positiveId,
  medida: z.string().trim().min(1).max(50),
  precio: money
})
const userInput = z.object({
  nombre: z.string().trim().min(1).max(255),
  email: z.string().trim().email().max(255),
  rol: z.enum(['admin', 'encargado', 'vendedor', 'operario', 'user']),
  password: z.string().min(12).max(1024)
})
const locationInput = z.object({
  nombre: z.string().trim().min(1).max(255),
  area: z.string().trim().max(255).optional(),
  monitoreada: z.coerce.boolean().default(true),
  x: z.coerce.number().int().min(-100000).max(100000).default(0),
  y: z.coerce.number().int().min(-100000).max(100000).default(0),
  estado: z.string().trim().min(1).max(255).default('active')
})
const zoneInput = z.object({
  nombre: z.string().trim().min(1).max(255),
  x: z.coerce.number().int().min(-100000).max(100000),
  y: z.coerce.number().int().min(-100000).max(100000),
  ancho: z.coerce.number().int().positive().max(100000),
  alto: z.coerce.number().int().positive().max(100000),
  color: z.string().trim().min(1).max(255)
})
const saleInput = z.object({
  idempotencyKey: z.string().uuid(),
  clienteId: positiveId.optional().nullable(),
  cliente: z.string().trim().min(1).max(255).default('Consumidor Final'),
  clienteNuevo: z.object({
    nombre: z.string().trim().min(1).max(255),
    email: z.union([z.string().trim().email().max(255), z.literal('')]).optional(),
    telefono: z.string().trim().max(20).optional(),
    taxId: z.string().trim().max(20).optional(),
    ivaCondition: z.string().trim().max(50).optional(),
    fiscalAddress: z.string().trim().max(500).optional()
  }).optional(),
  vendedor: z.string().trim().min(1).max(255).default('Panel de gestión'),
  fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  estado: z.enum(['Completada', 'Pendiente']).default('Completada'),
  medioPago: z.enum(['cash', 'transfer', 'card', 'other']).default('cash'),
  items: z.array(z.object({
    productoId: positiveId,
    cantidad: z.coerce.number().int().positive().max(1000000),
    medida: z.string().trim().max(50).optional()
  })).min(1).max(100)
})

function requireRow<T>(row: T | undefined, action: string): T {
  if (!row) throw new Error(`La base no devolvió el registro al ${action}.`)
  return row
}

function throwWriteError(error: unknown): never {
  if (isUniqueConstraintError(error)) {
    throw createError({ statusCode: 409, statusMessage: 'Ya existe un registro con esos datos únicos.' })
  }
  if (typeof error === 'object' && error !== null && 'statusCode' in error) throw error
  console.error('Error al crear un registro de gestión:', error)
  throw createError({ statusCode: 500, statusMessage: 'No se pudo guardar el registro.' })
}

export default defineEventHandler(async (event) => {
  const section = getRouterParam(event, 'section') ?? ''
  if (!managementSections.includes(section as typeof managementSections[number])) {
    throw createError({ statusCode: 404, statusMessage: 'La sección solicitada no existe.' })
  }
  const actor = requireSectionAccess(event, section, 'write')
  const body: unknown = await readBody(event)
  const db = useDrizzle()

  try {
    switch (section) {
      case 'productos': {
        const input = productInput.parse(body)
        const product = await db.transaction(async (tx) => {
          const [category] = await tx.select({ id: categories.id, name: categories.name })
            .from(categories)
            .where(and(eq(categories.id, input.categoryId), sql`${categories.deletedAt} is null and ${categories.archivedAt} is null`))
            .limit(1)
          if (!category) throw createError({ statusCode: 400, statusMessage: 'Selecciona una categoría activa.' })
          const inserted = requireRow((await tx.insert(products).values({
            name: input.nombre,
            category: category.name,
            categoryId: category.id,
            description: input.descripcion || null,
            purchasePrice: input.precioCompra.toFixed(2),
            salePrice: input.precio.toFixed(2),
            stock: input.stock,
            potSize: input.potSize || null,
            imageUrl: input.imageUrl || null,
            published: input.estado === 'Publicado',
            sku: null
          }).returning({ id: products.id }))[0], 'crear el producto')
          const sku = `VE-${String(inserted.id).padStart(6, '0')}`
          const created = requireRow((await tx.update(products).set({ sku }).where(eq(products.id, inserted.id)).returning())[0], 'asignar el SKU')
          if (input.stock > 0) {
            await tx.insert(stockMovements).values({
              productId: created.id,
              type: 'MANUAL_ADJUSTMENT',
              quantity: input.stock,
              previousStock: 0,
              newStock: input.stock,
              previousPrice: null,
              newPrice: created.salePrice
            })
          }
          return created
        })
        await logAuditEvent(event, {
          action: 'PRODUCT_CREATED',
          entity: 'products',
          entityId: String(product.id),
          details: { before: null, after: product }
        })
        await invalidateManagementCategoriesCache()
        return { success: true, data: { id: String(product.id), sku: product.sku } }
      }

      case 'accesos': {
        const input = userInput.parse(body)
        const password = await hash(input.password, 12)
        const user = requireRow((await db.insert(users).values({
          name: input.nombre,
          email: input.email.toLowerCase(),
          password,
          role: input.rol,
          createdAt: new Date()
        }).returning({
          id: users.id,
          name: users.name,
          email: users.email,
          role: users.role
        }))[0], 'crear el usuario')
        await logAuditEvent(event, {
          action: 'USER_CREATED',
          entity: 'users',
          entityId: String(user.id),
          details: { before: null, after: user }
        })
        return { success: true, data: { id: String(user.id) } }
      }

      case 'clientes': {
        const input = customerInput.parse(body)
        const row = requireRow((await db.insert(customers).values({
          name: input.nombre,
          email: input.email || null,
          phone: input.telefono || null,
          address: input.localidad || null,
          taxId: input.taxId || null,
          ivaCondition: input.ivaCondition || null,
          fiscalAddress: input.fiscalAddress || null
        }).returning({ id: customers.id }))[0], 'crear el cliente')
        return { success: true, data: { id: String(row.id) } }
      }

      case 'proveedores': {
        const input = supplierInput.parse(body)
        const row = requireRow((await db.insert(suppliers).values({ name: input.nombre }).returning({ id: suppliers.id }))[0], 'crear el proveedor')
        return { success: true, data: { id: String(row.id) } }
      }

      case 'categorias': {
        const input = z.object({
          nombre: z.string().trim().min(1).max(50),
          descripcion: z.string().trim().max(500).optional()
        }).parse(body)
        const [category] = await db.insert(categories).values({
          name: input.nombre,
          description: input.descripcion || null
        }).returning({ id: categories.id, name: categories.name })
        if (!category) throw new Error('La base no devolvió la categoría creada.')
        await invalidateManagementCategoriesCache()
        return { success: true, data: { id: String(category.id), nombre: category.name } }
      }

      case 'ventas': {
        const input = saleInput.parse(body)
        const totalsByProduct = new Map<number, number>()
        for (const item of input.items) {
          totalsByProduct.set(item.productoId, (totalsByProduct.get(item.productoId) ?? 0) + item.cantidad)
        }

        const sale = await db.transaction(async (tx) => {
          await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${input.idempotencyKey}))`)
          const [existingSale] = await tx.select({
            id: sales.id,
            total: sales.totalPrice
          }).from(sales).where(eq(sales.idempotencyKey, input.idempotencyKey)).limit(1)
          if (existingSale) {
            return {
              ...existingSale,
              total: Number(existingSale.total),
              createdCustomer: null,
              duplicate: true
            }
          }

          let customerId = input.clienteId ?? null
          let customerName = input.cliente
          let customerTaxId: string | null = null
          let customerIvaCondition: string | null = null
          let customerFiscalAddress: string | null = null
          let createdCustomer: { id: number, name: string } | null = null
          if (input.clienteNuevo) {
            const normalizedName = input.clienteNuevo.nombre.trim()
            await tx.execute(sql`select pg_advisory_xact_lock(hashtext(lower(${normalizedName})))`)
            const [existingCustomer] = await tx.select({
              id: customers.id,
              name: customers.name,
              taxId: customers.taxId,
              ivaCondition: customers.ivaCondition,
              fiscalAddress: customers.fiscalAddress
            }).from(customers)
              .where(sql`lower(btrim(${customers.name})) = lower(${normalizedName}) and ${customers.deletedAt} is null and ${customers.archivedAt} is null`)
              .limit(1)

            if (existingCustomer) {
              customerId = Number(existingCustomer.id)
              customerName = existingCustomer.name
              customerTaxId = existingCustomer.taxId || input.clienteNuevo.taxId || null
              customerIvaCondition = existingCustomer.ivaCondition || input.clienteNuevo.ivaCondition || null
              customerFiscalAddress = existingCustomer.fiscalAddress || input.clienteNuevo.fiscalAddress || null
            } else {
              const insertedCustomer = requireRow((await tx.insert(customers).values({
                name: normalizedName,
                email: input.clienteNuevo.email || null,
                phone: input.clienteNuevo.telefono || null,
                taxId: input.clienteNuevo.taxId || null,
                ivaCondition: input.clienteNuevo.ivaCondition || null,
                fiscalAddress: input.clienteNuevo.fiscalAddress || null
              }).returning({ id: customers.id, name: customers.name }))[0], 'crear el cliente de la venta')
              customerId = Number(insertedCustomer.id)
              customerName = insertedCustomer.name
              createdCustomer = { id: customerId, name: customerName }
            }
          } else if (customerId !== null) {
            const [customer] = await tx.select({
              id: customers.id,
              name: customers.name,
              taxId: customers.taxId,
              ivaCondition: customers.ivaCondition,
              fiscalAddress: customers.fiscalAddress
            }).from(customers)
              .where(sql`${customers.id} = ${customerId} and ${customers.deletedAt} is null and ${customers.archivedAt} is null`).limit(1)
            if (!customer) throw createError({ statusCode: 400, statusMessage: 'El cliente no existe o está eliminado.' })
            customerName = customer.name
            customerTaxId = customer.taxId
            customerIvaCondition = customer.ivaCondition
            customerFiscalAddress = customer.fiscalAddress
          }

          const now = new Date()
          const appliesInventory = input.estado === 'Completada'
          const pricedItems = await priceSaleLines(tx, input.items.map(item => ({
            productId: item.productoId,
            quantity: item.cantidad,
            potSize: item.medida
          })))
          let total = pricedItems.reduce((sum, item) => sum + item.quantity * Number(item.unitPrice), 0)
          total = Math.round((total + Number.EPSILON) * 100) / 100
          if (!Number.isFinite(total) || total > 9999999999.99) {
            throw createError({ statusCode: 400, statusMessage: 'El total de la venta excede el máximo permitido.' })
          }

          if (appliesInventory) {
            for (const [productId, quantity] of totalsByProduct) {
              const [product] = await tx.select({ id: products.id, name: products.name, stock: products.stock })
                .from(products)
                .where(sql`${products.id} = ${productId} and ${products.deletedAt} is null and ${products.archivedAt} is null`)
                .for('update')
              if (!product) {
                throw createError({ statusCode: 400, statusMessage: 'Uno de los productos no existe o está eliminado.' })
              }
              if (product.stock < quantity) {
                throw createError({ statusCode: 409, statusMessage: `Stock insuficiente para "${product.name}". Disponible: ${product.stock}.` })
              }
              try {
                await applyStockDelta(tx, productId, -quantity, 'SALE')
              } catch (error) {
                if (typeof error === 'object' && error !== null && 'statusCode' in error && error.statusCode === 404) {
                  throw createError({ statusCode: 400, statusMessage: 'Uno de los productos no existe o está eliminado.' })
                }
                throw error
              }
            }
          }

          const created = requireRow((await tx.insert(sales).values({
            userId: actor.id,
            customerId,
            customer: customerName,
            seller: actor.name,
            date: input.fecha,
            status: input.estado,
            totalPrice: total.toFixed(2),
            paymentMethod: input.medioPago,
            idempotencyKey: input.idempotencyKey,
            invoiceType: 99,
            pointOfSale: 1,
            customerFiscalAddress,
            customerIvaCondition,
            docNumber: customerTaxId,
            docType: 99,
            netAmount: total.toFixed(2),
            vatAmount: '0.00',
            billingStatus: 'not_invoiced',
            inventoryAppliedAt: appliesInventory ? now : null
          }).returning({ id: sales.id }))[0], 'crear la venta')

          for (const item of pricedItems) {
            await tx.insert(saleItems).values({
              saleId: created.id,
              productId: item.productId,
              quantity: item.quantity,
              unitPrice: item.unitPrice,
              potSize: item.potSize
            })
          }
          return { ...created, total, createdCustomer, duplicate: false }
        }).catch(async (error) => {
          if (!isUniqueConstraintError(error)) throw error
          const [existingSale] = await db.select({
            id: sales.id,
            total: sales.totalPrice
          }).from(sales).where(eq(sales.idempotencyKey, input.idempotencyKey)).limit(1)
          if (!existingSale) throw error
          return {
            ...existingSale,
            total: Number(existingSale.total),
            createdCustomer: null,
            duplicate: true
          }
        })
        if (sale.duplicate) {
          return { success: true, data: { id: String(sale.id), total: sale.total } }
        }
        if (sale.createdCustomer) {
          await logAuditEvent(event, {
            action: 'CUSTOMER_CREATED',
            entity: 'customers',
            entityId: String(sale.createdCustomer.id),
            details: {
              before: null,
              after: sale.createdCustomer,
              createdDuringSale: sale.id
            }
          })
        }
        await logAuditEvent(event, {
          action: input.estado === 'Completada' ? 'STOCK_ADJUSTED' : 'SALE_CREATED',
          entity: 'sales',
          entityId: String(sale.id),
          details: {
            before: null,
            after: { id: sale.id, total: sale.total, status: input.estado, items: input.items },
            inventoryAdjusted: input.estado === 'Completada'
          }
        })
        return { success: true, data: { id: String(sale.id), total: sale.total } }
      }

      case 'compras': {
        const input = purchaseInput.parse(body)
        const purchase = await db.transaction(async (tx) => {
          const [product] = await tx.select({ id: products.id }).from(products)
            .where(sql`${products.id} = ${input.productoId} and ${products.deletedAt} is null and ${products.archivedAt} is null`).limit(1)
          const [supplier] = await tx.select({ id: suppliers.id }).from(suppliers)
            .where(sql`${suppliers.id} = ${input.proveedorId} and ${suppliers.deletedAt} is null and ${suppliers.archivedAt} is null`).limit(1)
          if (!product || !supplier) throw createError({ statusCode: 400, statusMessage: 'Selecciona un producto y proveedor activos.' })

          const created = requireRow((await tx.insert(purchases).values({
            productId: input.productoId,
            supplierId: input.proveedorId,
            quantity: input.cantidad,
            purchasePrice: input.precio.toFixed(2),
            purchaseDate: new Date(input.fecha)
          }).returning({ id: purchases.id }))[0], 'crear la compra')
          await applyStockDelta(tx, input.productoId, input.cantidad, 'REBOOT_IN')
          return created
        })
        await logAuditEvent(event, {
          action: 'STOCK_ADJUSTED',
          entity: 'purchases',
          entityId: String(purchase.id),
          details: {
            before: null,
            after: {
              id: purchase.id,
              productId: input.productoId,
              supplierId: input.proveedorId,
              quantity: input.cantidad,
              purchasePrice: input.precio,
              purchaseDate: input.fecha
            },
            inventoryAdjustment: { productId: input.productoId, quantity: input.cantidad }
          }
        })
        return { success: true, data: { id: String(purchase.id) } }
      }

      case 'precios-proveedor': {
        const input = supplierPriceInput.parse(body)
        const row = requireRow((await db.insert(supplierPrices).values({
          productId: input.productoId,
          supplierId: input.proveedorId,
          purchasePrice: input.precio.toFixed(2),
          validFrom: input.desde ? new Date(input.desde) : new Date(),
          validTo: input.hasta ? new Date(input.hasta) : null
        }).returning({ id: supplierPrices.id }))[0], 'crear el precio de proveedor')
        return { success: true, data: { id: String(row.id) } }
      }

      case 'precios-maceta': {
        const input = plantPriceInput.parse(body)
        const row = requireRow((await db.insert(plantPotPrices).values({
          productId: input.productoId,
          potSize: input.medida,
          price: input.precio.toFixed(2)
        }).returning({ id: plantPotPrices.id }))[0], 'crear el precio por tamaño de maceta')
        return { success: true, data: { id: String(row.id) } }
      }

      case 'ubicaciones': {
        const input = locationInput.parse(body)
        const row = requireRow((await db.insert(locations).values({
          name: input.nombre,
          area: input.area || null,
          isMonitored: input.monitoreada,
          x: input.x,
          y: input.y,
          status: input.estado
        }).returning({ id: locations.id }))[0], 'crear la ubicación')
        return { success: true, data: { id: String(row.id) } }
      }

      case 'zonas': {
        const input = zoneInput.parse(body)
        const id = crypto.randomUUID()
        await db.insert(zones).values({
          id,
          name: input.nombre,
          x: input.x,
          y: input.y,
          width: input.ancho,
          height: input.alto,
          color: input.color
        })
        return { success: true, data: { id } }
      }

      default:
        throw createError({ statusCode: 405, statusMessage: 'Esta sección se deriva de otros registros y no admite altas directas.' })
    }
  } catch (error) {
    if (error instanceof z.ZodError) {
      throw createError({ statusCode: 400, statusMessage: error.issues[0]?.message ?? 'Los datos enviados no son válidos.' })
    }
    return throwWriteError(error)
  }
})

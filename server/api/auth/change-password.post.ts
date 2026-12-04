import { compare, hash } from 'bcryptjs'
import { and, eq, sql } from 'drizzle-orm'
import { readBody, setResponseHeader } from 'h3'
import { z } from 'zod'
import { users } from '../../../src/db/schema'
import { logAuditEvent } from '../../utils/audit'
import { requireRole, setAuthSession } from '../../utils/auth'
import { useDrizzle } from '../../utils/drizzle'
import { notDeleted } from '../../utils/soft-delete'

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(1024),
  newPassword: z.string().min(12, 'La nueva contraseña debe tener al menos 12 caracteres.').max(1024)
})

export default defineEventHandler(async (event) => {
  setResponseHeader(event, 'Cache-Control', 'no-store')
  const actor = requireRole(event, 'admin', 'encargado', 'vendedor')

  let input: z.infer<typeof changePasswordSchema>
  try {
    input = changePasswordSchema.parse(await readBody(event))
  } catch (error) {
    if (error instanceof z.ZodError) {
      throw createError({
        statusCode: 400,
        statusMessage: error.issues[0]?.message ?? 'Datos inválidos para cambiar la contraseña.'
      })
    }
    throw error
  }

  if (input.currentPassword === input.newPassword) {
    throw createError({
      statusCode: 400,
      statusMessage: 'La nueva contraseña debe ser diferente a la actual.'
    })
  }

  const db = useDrizzle()
  const [user] = await db.select({
    id: users.id,
    name: users.name,
    email: users.email,
    password: users.password,
    role: users.role,
    tokenVersion: users.tokenVersion
  }).from(users).where(and(eq(users.id, actor.id), notDeleted(users))).limit(1)

  if (!user) {
    throw createError({
      statusCode: 404,
      statusMessage: 'Usuario no encontrado.'
    })
  }

  const compatibleHash = user.password.replace(/^\$2y\$/, '$2b$')
  if (!await compare(input.currentPassword, compatibleHash)) {
    throw createError({
      statusCode: 401,
      statusMessage: 'La contraseña actual es incorrecta.'
    })
  }

  const nextPasswordHash = await hash(input.newPassword, 12)
  const [updated] = await db.transaction(async (tx) => {
    const [row] = await tx.update(users).set({
      password: nextPasswordHash,
      tokenVersion: sql`${users.tokenVersion} + 1`
    }).where(and(eq(users.id, actor.id), notDeleted(users))).returning({
      id: users.id,
      name: users.name,
      email: users.email,
      role: users.role,
      tokenVersion: users.tokenVersion
    })
    if (!row) {
      throw createError({ statusCode: 404, statusMessage: 'No se pudo actualizar la contraseña.' })
    }
    await logAuditEvent(event, {
      action: 'PASSWORD_CHANGED',
      entity: 'users',
      entityId: String(actor.id),
      details: { selfService: true, tokenVersion: row.tokenVersion }
    }, tx)
    return [row]
  })

  if (!updated) {
    throw createError({ statusCode: 500, statusMessage: 'No se pudo actualizar la contraseña.' })
  }

  await setAuthSession(event, {
    id: Number(updated.id),
    name: updated.name,
    email: updated.email,
    role: updated.role,
    tokenVersion: updated.tokenVersion
  })

  return { success: true }
})

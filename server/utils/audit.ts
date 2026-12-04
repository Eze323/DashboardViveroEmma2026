import { getRequestIP } from 'h3'
import type { H3Event } from 'h3'
import { auditLogs } from '../../src/db/schema'
import { useDrizzle } from './drizzle'

type DrizzleExecutor = ReturnType<typeof useDrizzle>
  | Parameters<Parameters<ReturnType<typeof useDrizzle>['transaction']>[0]>[0]

export interface AuditEventInput {
  action: string
  entity: string
  entityId: string
  details: Record<string, unknown>
}

export async function logAuditEvent(
  event: H3Event,
  input: AuditEventInput,
  executor?: DrizzleExecutor
): Promise<void> {
  const user = event.context.user
  if (!user) {
    throw createError({
      statusCode: 401,
      statusMessage: 'No se puede registrar la auditoría sin un usuario autenticado.'
    })
  }

  const db = executor ?? useDrizzle()
  await db.insert(auditLogs).values({
    userId: user.id,
    action: input.action,
    entity: input.entity,
    entityId: input.entityId,
    details: input.details,
    ipAddress: getRequestIP(event, { xForwardedFor: true }) ?? null
  })
}

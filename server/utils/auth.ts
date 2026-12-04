import { getCookie, getHeader, getRequestIP, getRequestURL, setCookie, setResponseHeader } from 'h3'
import type { H3Event } from 'h3'
import { and, eq, sql } from 'drizzle-orm'
import { compare } from 'bcryptjs'
import { authLoginAttempts, users } from '../../src/db/schema'
import { useDrizzle } from './drizzle'
import { getServerEnvironment } from './server-environment'
import type { ManagementSection } from './management'
import { notDeleted } from './soft-delete'

const AUTH_COOKIE = 'vivero_session'
const SESSION_DURATION_SECONDS = 60 * 60 * 8
const LOGIN_WINDOW_MS = 15 * 60 * 1000
const LOGIN_LOCK_MS = 15 * 60 * 1000
const LOGIN_MAX_FAILURES_EMAIL = 5
const LOGIN_MAX_FAILURES_IP = 20

export type UserRole = 'admin' | 'encargado' | 'vendedor' | 'operario' | 'user'
type SectionAction = 'read' | 'write' | 'delete' | 'restore'

const panelRoles: readonly UserRole[] = ['admin', 'encargado', 'vendedor']
const managerRoles: readonly UserRole[] = ['admin', 'encargado']
const adminRoles: readonly UserRole[] = ['admin']

const sectionPermissions: Record<ManagementSection, Record<SectionAction, readonly UserRole[]>> = {
  'productos': { read: panelRoles, write: managerRoles, delete: adminRoles, restore: adminRoles },
  'clientes': { read: panelRoles, write: panelRoles, delete: managerRoles, restore: managerRoles },
  'ventas': { read: panelRoles, write: panelRoles, delete: panelRoles, restore: managerRoles },
  'facturas': { read: panelRoles, write: [], delete: [], restore: [] },
  'categorias': { read: panelRoles, write: managerRoles, delete: managerRoles, restore: managerRoles },
  'proveedores': { read: panelRoles, write: managerRoles, delete: managerRoles, restore: managerRoles },
  'vendedores': { read: panelRoles, write: [], delete: [], restore: [] },
  'compras': { read: panelRoles, write: managerRoles, delete: managerRoles, restore: managerRoles },
  'precios-proveedor': { read: panelRoles, write: managerRoles, delete: managerRoles, restore: managerRoles },
  'precios-maceta': { read: panelRoles, write: managerRoles, delete: managerRoles, restore: managerRoles },
  'ubicaciones': { read: panelRoles, write: managerRoles, delete: managerRoles, restore: managerRoles },
  'zonas': { read: panelRoles, write: managerRoles, delete: managerRoles, restore: managerRoles },
  'accesos': { read: adminRoles, write: adminRoles, delete: adminRoles, restore: adminRoles }
}

export interface AuthUser {
  id: number
  name: string
  email: string
  role: UserRole | null
  tokenVersion: number
}

interface SessionPayload {
  userId: number
  email: string
  role: AuthUser['role']
  tokenVersion: number
  expiresAt: number
}

export function canAccessPanel(role: AuthUser['role']): boolean {
  return role === 'admin' || role === 'encargado' || role === 'vendedor'
}

export function requireRole(event: H3Event, ...allowedRoles: UserRole[]): AuthUser {
  const user = event.context.user
  if (!user) {
    throw createError({
      statusCode: 401,
      statusMessage: 'Debes iniciar sesión para continuar.'
    })
  }
  if (!user.role || !allowedRoles.includes(user.role)) {
    throw createError({
      statusCode: 403,
      statusMessage: 'Tu cuenta no tiene permisos para esta operación.'
    })
  }
  return user
}

export function requireSectionAccess(
  event: H3Event,
  section: string,
  action: SectionAction
): AuthUser {
  if (!Object.prototype.hasOwnProperty.call(sectionPermissions, section)) {
    throw createError({ statusCode: 404, statusMessage: 'La sección solicitada no existe.' })
  }
  const permissions = sectionPermissions[section as ManagementSection][action]
  return requireRole(event, ...permissions)
}

export function assertSameOriginMutation(event: H3Event): void {
  const method = event.method.toUpperCase()
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return

  const requestUrl = getRequestURL(event)
  const forwardedHost = getServerEnvironment().NETLIFY === 'true'
    ? getHeader(event, 'x-forwarded-host')?.split(',')[0]?.trim()
    : undefined
  const expectedHost = (forwardedHost || getHeader(event, 'host') || requestUrl.host).toLowerCase()
  const originHeader = getHeader(event, 'origin')
  const refererHeader = getHeader(event, 'referer')

  const sourceOrigin = originHeader || (refererHeader
    ? (() => {
        try {
          return new URL(refererHeader).origin
        } catch {
          return ''
        }
      })()
    : '')

  if (!sourceOrigin) {
    throw createError({
      statusCode: 403,
      statusMessage: 'La solicitud no incluye un origen verificable.'
    })
  }

  let parsedHost: string
  try {
    parsedHost = new URL(sourceOrigin).host.toLowerCase()
  } catch {
    throw createError({
      statusCode: 403,
      statusMessage: 'Origen de solicitud inválido.'
    })
  }

  if (parsedHost !== expectedHost) {
    throw createError({
      statusCode: 403,
      statusMessage: 'Solicitud rechazada por validación de origen.'
    })
  }
}

export function isSessionSecretConfigured(event?: H3Event): boolean {
  const config = event ? useRuntimeConfig(event) : useRuntimeConfig()
  const environment = getServerEnvironment()
  const secret = config.jwtSecret
    || environment.NUXT_JWT_SECRET
    || environment.JWT_SECRET
  return typeof secret === 'string' && secret.length >= 32
}

function getSessionSecret(event: H3Event): string {
  const config = useRuntimeConfig(event)
  const environment = getServerEnvironment()
  const secret = config.jwtSecret
    || environment.NUXT_JWT_SECRET
    || environment.JWT_SECRET
  if (typeof secret !== 'string' || secret.length < 32) {
    throw createError({
      statusCode: 503,
      statusMessage: 'La autenticación del panel no está configurada.'
    })
  }

  return secret
}

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function decodeBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/')
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=')
  const binary = atob(padded)
  const bytes = new Uint8Array(new ArrayBuffer(binary.length))
  for (let index = 0; index < binary.length; index++) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}

async function getHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  )
}

async function hashAttemptKey(prefix: string, value: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`${prefix}:${value}`)
  ))
  return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('')
}

function getClientIp(event: H3Event): string | null {
  return getRequestIP(event, { xForwardedFor: true }) ?? null
}

async function getAttemptKeys(event: H3Event, email: string): Promise<Array<{ key: string, maxFailures: number }>> {
  const normalizedEmail = email.trim().toLowerCase()
  const keys: Array<{ key: string, maxFailures: number }> = [{
    key: await hashAttemptKey('vivero-login', normalizedEmail),
    maxFailures: LOGIN_MAX_FAILURES_EMAIL
  }]
  const ip = getClientIp(event)
  if (ip) {
    keys.push({
      key: await hashAttemptKey('vivero-login-ip', ip),
      maxFailures: LOGIN_MAX_FAILURES_IP
    })
  }
  return keys
}

export async function assertLoginAllowed(event: H3Event, email: string): Promise<void> {
  const keys = await getAttemptKeys(event, email)
  const db = useDrizzle()
  if (Math.random() < 0.05) {
    await db.delete(authLoginAttempts)
      .where(sql`${authLoginAttempts.updatedAt} <= now() - interval '24 hours'`)
  }

  for (const { key } of keys) {
    const [attempt] = await db.select({ lockedUntil: authLoginAttempts.lockedUntil })
      .from(authLoginAttempts)
      .where(eq(authLoginAttempts.key, key))
      .limit(1)

    if (attempt?.lockedUntil && attempt.lockedUntil.getTime() > Date.now()) {
      const retryAfter = Math.ceil((attempt.lockedUntil.getTime() - Date.now()) / 1000)
      setResponseHeader(event, 'Retry-After', retryAfter)
      throw createError({
        statusCode: 429,
        statusMessage: 'Demasiados intentos. Espera unos minutos antes de volver a intentar.'
      })
    }
  }
}

export async function recordLoginFailure(event: H3Event, email: string): Promise<void> {
  const keys = await getAttemptKeys(event, email)
  const db = useDrizzle()
  const now = new Date()
  const windowExpired = new Date(now.getTime() - LOGIN_WINDOW_MS)
  const lockedUntil = new Date(now.getTime() + LOGIN_LOCK_MS)

  for (const { key, maxFailures } of keys) {
    await db.insert(authLoginAttempts).values({
      key,
      failureCount: 1,
      windowStartedAt: now,
      updatedAt: now
    }).onConflictDoUpdate({
      target: authLoginAttempts.key,
      set: {
        failureCount: sql`CASE WHEN ${authLoginAttempts.windowStartedAt} <= ${windowExpired} THEN 1 ELSE ${authLoginAttempts.failureCount} + 1 END`,
        windowStartedAt: sql`CASE WHEN ${authLoginAttempts.windowStartedAt} <= ${windowExpired} THEN ${now} ELSE ${authLoginAttempts.windowStartedAt} END`,
        lockedUntil: sql`CASE
          WHEN ${authLoginAttempts.windowStartedAt} <= ${windowExpired} THEN NULL
          WHEN ${authLoginAttempts.failureCount} + 1 >= ${maxFailures} THEN ${lockedUntil}
          ELSE ${authLoginAttempts.lockedUntil}
        END`,
        updatedAt: now
      }
    })
  }
}

export async function clearLoginFailures(email: string): Promise<void> {
  const key = await hashAttemptKey('vivero-login', email.trim().toLowerCase())
  const db = useDrizzle()
  await db.delete(authLoginAttempts).where(eq(authLoginAttempts.key, key))
}

export async function verifyCredentials(event: H3Event, email: string, password: string): Promise<AuthUser | null> {
  getSessionSecret(event)
  const normalizedEmail = email.trim().toLowerCase()
  const db = useDrizzle()
  const [user] = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      password: users.password,
      role: users.role,
      tokenVersion: users.tokenVersion
    })
    .from(users)
    .where(and(sql`lower(${users.email}) = ${normalizedEmail}`, notDeleted(users)))
    .limit(1)

  if (!user) return null

  const compatiblePasswordHash = user.password.replace(/^\$2y\$/, '$2b$')
  if (!await compare(password, compatiblePasswordHash)) return null

  const id = Number(user.id)
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw createError({
      statusCode: 500,
      statusMessage: 'La cuenta tiene un identificador inválido.'
    })
  }

  return {
    id,
    name: user.name,
    email: user.email,
    role: user.role,
    tokenVersion: user.tokenVersion
  }
}

export async function setAuthSession(event: H3Event, user: AuthUser): Promise<void> {
  const payload: SessionPayload = {
    userId: user.id,
    email: user.email,
    role: user.role,
    tokenVersion: user.tokenVersion,
    expiresAt: Date.now() + SESSION_DURATION_SECONDS * 1000
  }
  const encodedPayload = encodeBase64Url(new TextEncoder().encode(JSON.stringify(payload)))
  const key = await getHmacKey(getSessionSecret(event))
  const signed = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(encodedPayload)))
  const signature = encodeBase64Url(signed)

  setCookie(event, AUTH_COOKIE, `${encodedPayload}.${signature}`, {
    httpOnly: true,
    secure: getServerEnvironment().NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_DURATION_SECONDS
  })
}

export function clearAuthSession(event: H3Event): void {
  setCookie(event, AUTH_COOKIE, '', {
    httpOnly: true,
    secure: getServerEnvironment().NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 0
  })
}

export async function getAuthSession(event: H3Event): Promise<SessionPayload | null> {
  const secret = getSessionSecret(event)

  const token = getCookie(event, AUTH_COOKIE)
  if (!token) return null

  const [encodedPayload, providedSignature, extraPart] = token.split('.')
  if (!encodedPayload || !providedSignature || extraPart !== undefined) return null

  let signature: Uint8Array<ArrayBuffer>
  try {
    signature = decodeBase64Url(providedSignature)
  } catch {
    return null
  }

  const key = await getHmacKey(secret)
  const isSignatureValid = await crypto.subtle.verify(
    'HMAC',
    key,
    signature,
    new TextEncoder().encode(encodedPayload)
  )
  if (!isSignatureValid) return null

  let payload: unknown
  try {
    payload = JSON.parse(new TextDecoder().decode(decodeBase64Url(encodedPayload)))
  } catch {
    return null
  }

  if (
    typeof payload === 'object'
    && payload !== null
    && 'userId' in payload
    && typeof payload.userId === 'number'
    && Number.isSafeInteger(payload.userId)
    && payload.userId > 0
    && 'email' in payload
    && typeof payload.email === 'string'
    && payload.email.length > 0
    && 'role' in payload
    && (payload.role === 'admin' || payload.role === 'encargado' || payload.role === 'vendedor' || payload.role === 'operario' || payload.role === 'user' || payload.role === null)
    && 'tokenVersion' in payload
    && typeof payload.tokenVersion === 'number'
    && Number.isSafeInteger(payload.tokenVersion)
    && 'expiresAt' in payload
    && typeof payload.expiresAt === 'number'
    && payload.expiresAt > Date.now()
  ) {
    const [user] = await useDrizzle().select({
      id: users.id,
      name: users.name,
      email: users.email,
      role: users.role,
      tokenVersion: users.tokenVersion
    }).from(users)
      .where(and(eq(users.id, payload.userId), sql`${users.deletedAt} is null`))
      .limit(1)
    if (!user || user.tokenVersion !== payload.tokenVersion) return null

    const id = Number(user.id)
    if (!Number.isSafeInteger(id) || id <= 0) return null
    event.context.user = {
      id,
      name: user.name,
      email: user.email,
      role: user.role,
      tokenVersion: user.tokenVersion
    }
    return {
      userId: payload.userId,
      email: user.email,
      role: user.role,
      tokenVersion: user.tokenVersion,
      expiresAt: payload.expiresAt
    }
  }

  return null
}

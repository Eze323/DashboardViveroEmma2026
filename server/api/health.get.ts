import { sql } from 'drizzle-orm'
import { setResponseHeader, setResponseStatus } from 'h3'
import { isSessionSecretConfigured } from '../utils/auth'
import { useDrizzle } from '../utils/drizzle'

export default defineEventHandler(async (event) => {
  setResponseHeader(event, 'Cache-Control', 'no-store')

  const authConfigured = isSessionSecretConfigured(event)
  let databaseOk = false

  try {
    await useDrizzle().execute(sql`select 1`)
    databaseOk = true
  } catch (error) {
    console.error('Healthcheck database check failed:', error)
  }

  const ok = authConfigured && databaseOk
  if (!ok) {
    setResponseStatus(event, 503)
  }

  return {
    ok,
    auth: authConfigured ? 'configured' : 'missing',
    database: databaseOk ? 'up' : 'down'
  }
})

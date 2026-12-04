import type { UserRole } from '~~/server/utils/auth'

export interface SessionUser {
  id: number
  name: string
  email: string
  role: UserRole | null
}

interface SessionResponse {
  authenticated: boolean
  user: SessionUser | null
}

export function useAuthSession() {
  const authenticated = useState<boolean>('auth-authenticated', () => false)
  const user = useState<SessionUser | null>('auth-user', () => null)
  const loaded = useState<boolean>('auth-loaded', () => false)

  async function refreshSession(force = false): Promise<SessionResponse> {
    if (loaded.value && !force) {
      return { authenticated: authenticated.value, user: user.value }
    }
    const response = await $fetch<SessionResponse>('/api/auth/session')
    authenticated.value = response.authenticated
    user.value = response.user
    loaded.value = true
    return response
  }

  function clearSession(): void {
    authenticated.value = false
    user.value = null
    loaded.value = false
  }

  const isAdmin = computed(() => user.value?.role === 'admin')
  const isManagerOrAdmin = computed(() => user.value?.role === 'admin' || user.value?.role === 'encargado')

  return {
    authenticated,
    user,
    loaded,
    isAdmin,
    isManagerOrAdmin,
    refreshSession,
    clearSession
  }
}

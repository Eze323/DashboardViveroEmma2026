export default defineNuxtPlugin(() => {
  let handlingUnauthorized = false

  const baseFetch = globalThis.$fetch
  globalThis.$fetch = baseFetch.create({
    onResponseError({ request, response }) {
      if (response.status !== 401 || handlingUnauthorized) return
      const url = typeof request === 'string' ? request : request.url
      if (url.includes('/api/auth/login') || url.includes('/api/auth/session')) return
      if (window.location.pathname === '/login') return

      handlingUnauthorized = true
      const { clearSession } = useAuthSession()
      clearSession()
      void Promise.resolve(navigateTo('/login?expired=1')).finally(() => {
        handlingUnauthorized = false
      })
    }
  })
})

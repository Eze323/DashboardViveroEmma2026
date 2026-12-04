export default defineNuxtRouteMiddleware(async (to) => {
  if (import.meta.server) return

  const { refreshSession } = useAuthSession()
  const { authenticated, user } = await refreshSession(true)

  if (to.path === '/login') {
    if (authenticated) return navigateTo(user?.role === 'admin' ? '/' : '/admin/ventas')
    return
  }

  if (!authenticated) return navigateTo('/login')
  if (to.path === '/' && user?.role !== 'admin') return navigateTo('/admin/ventas')
  if (to.path === '/admin/accesos' && user?.role !== 'admin') return navigateTo('/admin/ventas')
  if (to.path === '/dashboard/inventory/replenish' && user?.role !== 'admin' && user?.role !== 'encargado') {
    return navigateTo('/admin/ventas')
  }
})

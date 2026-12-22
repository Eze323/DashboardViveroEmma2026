<script setup lang="ts">
import type { NavigationMenuItem } from '@nuxt/ui'

const open = ref(false)
const { isAdmin, isManagerOrAdmin } = useAuthSession()

const mainLinks = computed<NavigationMenuItem[]>(() => [
  ...(isAdmin.value
    ? [{
        label: 'Resumen',
        icon: 'i-lucide-house',
        to: '/'
      }]
    : []),
  {
    label: 'Ventas',
    icon: 'i-lucide-shopping-bag',
    to: '/admin/ventas'
  },
  ...(isManagerOrAdmin.value
    ? [{
        label: 'Caja',
        icon: 'i-lucide-wallet',
        to: '/admin/caja'
      }]
    : []),
  {
    label: 'Productos',
    icon: 'i-lucide-flower-2',
    to: '/admin/productos'
  },
  {
    label: 'Clientes',
    icon: 'i-lucide-users',
    to: '/admin/clientes'
  },
  {
    label: 'Facturas',
    icon: 'i-lucide-receipt-text',
    to: '/admin/facturas'
  }
])

const managementLinks = computed<NavigationMenuItem[]>(() => {
  if (!isManagerOrAdmin.value) {
    return [{
      label: 'Vendedores',
      icon: 'i-lucide-contact-round',
      to: '/admin/vendedores'
    }]
  }

  return [{
    label: 'Categorías',
    icon: 'i-lucide-folders',
    to: '/admin/categorias'
  }, {
    label: 'Ingreso de reposiciones',
    icon: 'i-lucide-package-plus',
    to: '/dashboard/inventory/replenish'
  }, {
    label: 'Proveedores',
    icon: 'i-lucide-truck',
    to: '/admin/proveedores'
  }, {
    label: 'Compras',
    icon: 'i-lucide-package-check',
    to: '/admin/compras'
  }, {
    label: 'Precios por maceta',
    icon: 'i-lucide-ruler',
    to: '/admin/precios-maceta'
  }, {
    label: 'Precios de proveedores',
    icon: 'i-lucide-tags',
    to: '/admin/precios-proveedor'
  }, {
    label: 'Vendedores',
    icon: 'i-lucide-contact-round',
    to: '/admin/vendedores'
  }, {
    label: 'Ubicaciones',
    icon: 'i-lucide-map-pin',
    to: '/admin/ubicaciones'
  }, {
    label: 'Zonas',
    icon: 'i-lucide-map',
    to: '/admin/zonas'
  }]
})

const settingsLinks = computed<NavigationMenuItem[]>(() => [
  ...(isAdmin.value
    ? [{
        label: 'Usuarios y accesos',
        icon: 'i-lucide-shield-check',
        to: '/admin/accesos'
      }]
    : []),
  {
    label: 'Mi cuenta',
    icon: 'i-lucide-user-cog',
    to: '/settings'
  }
])

const searchLinks = computed(() => [...mainLinks.value, ...managementLinks.value, ...settingsLinks.value].map(item => ({
  label: item.label,
  icon: item.icon,
  to: item.to
})))

const groups = computed(() => [{
  label: 'Secciones',
  id: 'sections',
  items: searchLinks.value
}])
</script>

<template>
  <UDashboardGroup unit="rem">
    <UDashboardSidebar
      id="default"
      v-model:open="open"
      collapsible
      resizable
      class="bg-elevated/25"
      :ui="{ footer: 'lg:border-t lg:border-default' }"
    >
      <template #header="{ collapsed }">
        <TeamsMenu :collapsed="collapsed" />
      </template>

      <template #default="{ collapsed }">
        <UDashboardSearchButton :collapsed="collapsed" class="bg-transparent ring-default" />

        <UNavigationMenu
          :collapsed="collapsed"
          :items="mainLinks"
          orientation="vertical"
          tooltip
          popover
        />

        <p v-if="!collapsed" class="px-2 pt-5 pb-2 text-xs font-medium uppercase tracking-wide text-muted">
          Gestión
        </p>
        <UNavigationMenu
          :collapsed="collapsed"
          :items="managementLinks"
          orientation="vertical"
          tooltip
          popover
        />

        <p v-if="!collapsed" class="px-2 pt-5 pb-2 text-xs font-medium uppercase tracking-wide text-muted">
          Administración
        </p>
        <UNavigationMenu
          :collapsed="collapsed"
          :items="settingsLinks"
          orientation="vertical"
          tooltip
          popover
          class="mt-auto"
        />
      </template>

      <template #footer="{ collapsed }">
        <UserMenu :collapsed="collapsed" />
      </template>
    </UDashboardSidebar>

    <UDashboardSearch :groups="groups" />

    <slot />

    <NotificationsSlideover />
    <ManagementPausedSaleBar />
  </UDashboardGroup>
</template>

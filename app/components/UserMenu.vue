<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'

defineProps<{
  collapsed?: boolean
}>()

const colorMode = useColorMode()
const toast = useToast()
const { user, clearSession } = useAuthSession()

const roleLabels: Record<string, string> = {
  admin: 'Administrador',
  encargado: 'Encargado',
  vendedor: 'Vendedor'
}

const displayName = computed(() => user.value?.name || 'Cuenta activa')
const roleLabel = computed(() => (user.value?.role ? roleLabels[user.value.role] : undefined) || 'Panel')
const initials = computed(() => {
  const parts = displayName.value.trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return 'VE'
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase()
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase()
})

const items = computed<DropdownMenuItem[][]>(() => [[{
  type: 'label',
  label: `${displayName.value} · ${roleLabel.value}`,
  avatar: {
    text: initials.value,
    alt: displayName.value
  }
}], [{
  label: 'Mi cuenta',
  icon: 'i-lucide-user-round',
  to: '/settings'
}, {
  label: 'Cambiar contraseña',
  icon: 'i-lucide-key-round',
  to: '/settings/security'
}], [{
  label: 'Apariencia',
  icon: 'i-lucide-sun-moon',
  children: [{
    label: 'Claro',
    icon: 'i-lucide-sun',
    type: 'checkbox',
    checked: colorMode.value === 'light',
    onSelect(event: Event) {
      event.preventDefault()
      colorMode.preference = 'light'
    }
  }, {
    label: 'Oscuro',
    icon: 'i-lucide-moon',
    type: 'checkbox',
    checked: colorMode.value === 'dark',
    onSelect(event: Event) {
      event.preventDefault()
      colorMode.preference = 'dark'
    }
  }]
}, {
  label: 'Cerrar sesión',
  icon: 'i-lucide-log-out',
  onSelect: logout
}]])

async function logout() {
  try {
    await $fetch('/api/auth/logout', { method: 'POST' })
    clearSession()
    await navigateTo('/login')
  } catch {
    toast.add({
      title: 'No se pudo cerrar la sesión',
      description: 'Inténtalo nuevamente.',
      color: 'error'
    })
  }
}
</script>

<template>
  <UDropdownMenu
    :items="items"
    :content="{ align: 'center', collisionPadding: 12 }"
    :ui="{ content: collapsed ? 'w-48' : 'w-(--reka-dropdown-menu-trigger-width)' }"
  >
    <UButton
      :avatar="{ text: initials, alt: displayName }"
      :label="collapsed ? undefined : displayName"
      :trailing-icon="collapsed ? undefined : 'i-lucide-chevrons-up-down'"
      color="neutral"
      variant="ghost"
      block
      :square="collapsed"
      class="data-[state=open]:bg-elevated"
    />
  </UDropdownMenu>
</template>

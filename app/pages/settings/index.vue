<script setup lang="ts">
const { user, refreshSession } = useAuthSession()

await refreshSession()

const roleLabels: Record<string, string> = {
  admin: 'Administrador',
  encargado: 'Encargado',
  vendedor: 'Vendedor'
}
</script>

<template>
  <UPageCard
    title="Información de la cuenta"
    description="Datos de tu usuario autenticado en el panel de Vivero Emma."
    variant="subtle"
  >
    <div class="space-y-4">
      <div class="flex flex-col justify-between gap-1 sm:flex-row sm:items-center">
        <span class="text-sm text-muted">Nombre</span>
        <span class="text-sm font-medium text-highlighted">{{ user?.name || '—' }}</span>
      </div>
      <USeparator />
      <div class="flex flex-col justify-between gap-1 sm:flex-row sm:items-center">
        <span class="text-sm text-muted">Correo electrónico</span>
        <span class="text-sm font-medium text-highlighted">{{ user?.email || '—' }}</span>
      </div>
      <USeparator />
      <div class="flex flex-col justify-between gap-1 sm:flex-row sm:items-center">
        <span class="text-sm text-muted">Rol asignado</span>
        <UBadge color="primary" variant="subtle">
          {{ user?.role ? roleLabels[user.role] ?? user.role : 'Sin rol' }}
        </UBadge>
      </div>
    </div>

    <template #footer>
      <UButton
        label="Cambiar contraseña"
        icon="i-lucide-key-round"
        to="/settings/security"
      />
    </template>
  </UPageCard>
</template>

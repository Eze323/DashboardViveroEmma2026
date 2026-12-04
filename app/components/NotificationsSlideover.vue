<script setup lang="ts">
interface OperationalAlert {
  id: string
  category: 'stock' | 'afip'
  severity: 'error' | 'warning'
  title: string
  description: string
  to: string
}

const { isNotificationsSlideoverOpen } = useDashboard()

const { data, pending, refresh } = await useFetch<{ total: number, alerts: OperationalAlert[] }>('/api/alerts', {
  lazy: true,
  default: () => ({ total: 0, alerts: [] })
})

watch(isNotificationsSlideoverOpen, (isOpen) => {
  if (isOpen) refresh()
})
</script>

<template>
  <USlideover
    v-model:open="isNotificationsSlideoverOpen"
    title="Alertas operativas"
  >
    <template #body>
      <div v-if="pending" class="space-y-3">
        <USkeleton v-for="item in 4" :key="item" class="h-14 w-full rounded-lg" />
      </div>

      <div v-else-if="!data.alerts.length" class="py-10 text-center text-sm text-muted">
        <UIcon name="i-lucide-check-circle-2" class="mx-auto mb-2 size-8 text-primary" />
        <p class="font-medium text-highlighted">
          Todo en orden
        </p>
        <p class="mt-1">
          No hay productos publicados con stock bajo ni comprobantes pendientes de conciliación.
        </p>
      </div>

      <div v-else class="space-y-1">
        <NuxtLink
          v-for="alert in data.alerts"
          :key="alert.id"
          :to="alert.to"
          class="flex items-start gap-3 rounded-lg px-3 py-2.5 transition-colors hover:bg-elevated/60"
        >
          <span
            class="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg"
            :class="alert.severity === 'error' ? 'bg-error/10 text-error' : 'bg-warning/10 text-warning'"
          >
            <UIcon
              :name="alert.category === 'afip' ? 'i-lucide-receipt-text' : 'i-lucide-package-alert'"
              class="size-4"
            />
          </span>

          <div class="min-w-0 flex-1 text-sm">
            <p class="truncate font-medium text-highlighted">
              {{ alert.title }}
            </p>
            <p class="text-xs text-muted">
              {{ alert.description }}
            </p>
          </div>
        </NuxtLink>
      </div>
    </template>
  </USlideover>
</template>

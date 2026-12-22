<script setup lang="ts">
import { useSalesDraftStore } from '~/stores/salesDraft'

const store = useSalesDraftStore()
const route = useRoute()

const visible = computed(() => store.hasPausedDraft && !store.isComposerOpen)

const formattedSubtotal = computed(() => new Intl.NumberFormat('es-AR', {
  style: 'currency',
  currency: 'ARS',
  maximumFractionDigits: 0
}).format(store.pausedSubtotal))

watch(visible, (isVisible) => {
  if (isVisible) {
    store.hydratePausedSummary()
  }
}, { immediate: true })

async function resume() {
  store.requestResume()
  if (route.path !== '/admin/ventas') {
    await navigateTo('/admin/ventas')
  }
}

function discard() {
  if (store.editingExistingSale) {
    store.cancelEditDraft()
  } else {
    store.clearDraft()
  }
}
</script>

<template>
  <Transition
    enter-active-class="transition duration-200 ease-out"
    enter-from-class="translate-y-4 opacity-0"
    enter-to-class="translate-y-0 opacity-100"
    leave-active-class="transition duration-150 ease-in"
    leave-from-class="translate-y-0 opacity-100"
    leave-to-class="translate-y-4 opacity-0"
  >
    <div
      v-if="visible"
      class="fixed right-4 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-50 w-[min(24rem,calc(100vw-2rem))] rounded-2xl border border-primary/30 bg-default/95 p-3.5 shadow-xl backdrop-blur-md md:bottom-4"
    >
      <div class="flex items-start justify-between gap-3">
        <div class="flex min-w-0 items-center gap-2.5">
          <span class="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <UIcon name="i-lucide-pause-circle" class="size-5" />
          </span>
          <div class="min-w-0">
            <p class="truncate text-sm font-semibold text-highlighted">
              {{ store.editingExistingSale && store.editingSaleId ? `Editando venta #${store.editingSaleId}` : 'Venta en pausa' }}
            </p>
            <p class="text-xs text-muted tabular-nums">
              {{ store.pausedItemCount }} {{ store.pausedItemCount === 1 ? 'artículo' : 'artículos' }} · {{ formattedSubtotal }}
            </p>
          </div>
        </div>
        <UButton
          icon="i-lucide-x"
          color="neutral"
          variant="ghost"
          size="xs"
          aria-label="Descartar venta en pausa"
          @click="discard"
        />
      </div>

      <div class="mt-3 flex items-center gap-2">
        <UButton
          label="Reanudar venta"
          icon="i-lucide-play"
          size="sm"
          class="flex-1 justify-center"
          @click="resume"
        />
        <UButton
          label="Descartar"
          color="neutral"
          variant="subtle"
          size="sm"
          @click="discard"
        />
      </div>
    </div>
  </Transition>
</template>

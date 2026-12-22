<script setup lang="ts">
import { downloadCsv } from '~/utils/csv'

interface CashClosePaymentSummary {
  paymentMethod: 'cash' | 'transfer' | 'card' | 'other'
  count: number
  total: number
  issuedTotal: number
  notInvoicedTotal: number
  errorTotal: number
}

interface CashCloseResponse {
  date: string
  byPaymentMethod: CashClosePaymentSummary[]
  totals: {
    saleCount: number
    total: number
    issuedTotal: number
    notInvoicedTotal: number
    invoiceErrorCount: number
    invoiceUncertainCount: number
    cancelledCount: number
    cancelledTotal: number
    refundCount: number
    refundTotal: number
  }
}

definePageMeta({ layout: 'default' })

const { isManagerOrAdmin } = useAuthSession()
const date = ref(new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10))
const countedCash = ref<number | undefined>()
const loading = ref(false)
const errorMessage = ref('')
const summary = ref<CashCloseResponse | null>(null)
const methodLabels: Record<CashClosePaymentSummary['paymentMethod'], string> = {
  cash: 'Efectivo',
  transfer: 'Transferencia',
  card: 'Tarjeta',
  other: 'Otro'
}

const expectedCash = computed(() =>
  summary.value?.byPaymentMethod.find(item => item.paymentMethod === 'cash')?.total ?? 0
)
const cashDifference = computed(() =>
  countedCash.value === undefined ? null : Math.round((countedCash.value - expectedCash.value + Number.EPSILON) * 100) / 100
)

function currency(value: number): string {
  return new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' }).format(value)
}

async function loadSummary(): Promise<void> {
  loading.value = true
  errorMessage.value = ''
  try {
    summary.value = await $fetch<CashCloseResponse>('/api/cash-close', { query: { date: date.value } })
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : 'No se pudo cargar el cierre de caja.'
  } finally {
    loading.value = false
  }
}

function printSummary(): void {
  window.print()
}

function exportSummary(): void {
  if (!summary.value) return
  const rows: Array<Record<string, unknown>> = summary.value.byPaymentMethod.map(item => ({
    medio: methodLabels[item.paymentMethod],
    comprobantes: item.count,
    total: item.total,
    facturadoArca: item.issuedTotal,
    noFacturado: item.notInvoicedTotal,
    conError: item.errorTotal
  }))
  rows.push({
    medio: 'TOTAL',
    comprobantes: summary.value.totals.saleCount,
    total: summary.value.totals.total,
    facturadoArca: summary.value.totals.issuedTotal,
    noFacturado: summary.value.totals.notInvoicedTotal,
    conError: summary.value.totals.invoiceErrorCount
  }, {
    medio: 'ARQUEO DE EFECTIVO',
    comprobantes: '',
    total: expectedCash.value,
    facturadoArca: countedCash.value ?? '',
    noFacturado: cashDifference.value ?? '',
    conError: ''
  }, {
    medio: 'ANULACIONES / DEVOLUCIONES',
    comprobantes: `${summary.value.totals.cancelledCount} / ${summary.value.totals.refundCount}`,
    total: summary.value.totals.cancelledTotal + summary.value.totals.refundTotal,
    facturadoArca: '',
    noFacturado: '',
    conError: ''
  })
  downloadCsv(rows, [
    { key: 'medio', label: 'Medio de pago' },
    { key: 'comprobantes', label: 'Ventas' },
    { key: 'total', label: 'Total' },
    { key: 'facturadoArca', label: 'Facturado en ARCA' },
    { key: 'noFacturado', label: 'No facturado en ARCA' },
    { key: 'conError', label: 'Total con error de facturación' }
  ], `cierre-caja-${summary.value.date}.csv`)
}

onMounted(() => {
  if (isManagerOrAdmin.value) void loadSummary()
})
</script>

<template>
  <UDashboardPanel id="cash-close">
    <template #header>
      <UDashboardNavbar title="Cierre de caja">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <main class="mx-auto w-full max-w-6xl space-y-5 px-4 py-5 sm:space-y-6 sm:px-6 sm:py-6">
        <div class="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <p class="text-sm text-muted">
            Totales de ventas completadas, facturación ARCA y arqueo de efectivo.
          </p>
          <div class="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
            <UButton
              label="Exportar CSV"
              icon="i-lucide-download"
              color="neutral"
              variant="subtle"
              class="w-full sm:w-auto"
              :disabled="!summary"
              @click="exportSummary"
            />
            <UButton
              label="Imprimir"
              icon="i-lucide-printer"
              color="neutral"
              variant="subtle"
              class="w-full sm:w-auto"
              :disabled="!summary"
              @click="printSummary"
            />
          </div>
        </div>

        <UAlert
          v-if="!isManagerOrAdmin"
          color="error"
          title="Acceso restringido"
          description="Solo administradores y encargados pueden consultar el cierre de caja."
        />
        <template v-else>
          <section class="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
            <UFormField label="Fecha del cierre">
              <UInput v-model="date" type="date" class="w-full text-base sm:text-sm" />
            </UFormField>
            <UButton
              label="Consultar"
              icon="i-lucide-search"
              class="min-h-[52px] w-full self-end sm:w-auto"
              :loading="loading"
              @click="loadSummary"
            />
          </section>

          <UAlert
            v-if="errorMessage"
            color="error"
            title="No se pudo cargar el cierre"
            :description="errorMessage"
          />
          <div v-else-if="loading && !summary" class="py-12 text-center text-sm text-muted">
            Cargando cierre...
          </div>

          <template v-if="summary">
            <section class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <UCard>
                <p class="text-sm text-muted">
                  Ventas completadas
                </p>
                <p class="mt-2 break-words text-xl font-bold tabular-nums text-highlighted sm:text-2xl">
                  {{ summary.totals.saleCount }}
                </p>
              </UCard>
              <UCard>
                <p class="text-sm text-muted">
                  Total vendido
                </p>
                <p class="mt-2 break-words text-xl font-bold tabular-nums text-highlighted sm:text-2xl">
                  {{ currency(summary.totals.total) }}
                </p>
              </UCard>
              <UCard>
                <p class="text-sm text-muted">
                  Facturado en ARCA
                </p>
                <p class="mt-2 break-words text-xl font-bold tabular-nums text-highlighted sm:text-2xl">
                  {{ currency(summary.totals.issuedTotal) }}
                </p>
              </UCard>
              <UCard>
                <p class="text-sm text-muted">
                  No facturado en ARCA
                </p>
                <p class="mt-2 break-words text-xl font-bold tabular-nums text-highlighted sm:text-2xl">
                  {{ currency(summary.totals.notInvoicedTotal) }}
                </p>
              </UCard>
            </section>

            <UAlert
              v-if="summary.totals.invoiceErrorCount || summary.totals.invoiceUncertainCount"
              color="warning"
              title="Comprobantes que requieren atención"
              :description="`${summary.totals.invoiceErrorCount} con error · ${summary.totals.invoiceUncertainCount} inciertos (conciliar antes de reintentar).`"
            />

            <section class="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(18rem,0.6fr)] sm:gap-5">
              <UCard>
                <template #header>
                  <h2 class="font-semibold text-highlighted">
                    Totales por medio de pago
                  </h2>
                </template>
                <div class="space-y-3 md:hidden">
                  <div
                    v-for="item in summary.byPaymentMethod"
                    :key="item.paymentMethod"
                    class="space-y-2 rounded-xl border border-default p-3 sm:p-4"
                  >
                    <div class="flex items-center justify-between gap-3">
                      <span class="font-semibold text-highlighted">{{ methodLabels[item.paymentMethod] }}</span>
                      <span class="text-sm text-muted">{{ item.count }} ventas</span>
                    </div>
                    <p class="break-words text-xl font-bold tabular-nums text-primary">
                      {{ currency(item.total) }}
                    </p>
                    <div class="grid grid-cols-2 gap-2 text-xs tabular-nums text-muted">
                      <span class="min-w-0 break-words">ARCA: {{ currency(item.issuedTotal) }}</span>
                      <span class="min-w-0 break-words">No facturado: {{ currency(item.notInvoicedTotal) }}</span>
                      <span v-if="item.errorTotal" class="min-w-0 break-words">Con error: {{ currency(item.errorTotal) }}</span>
                    </div>
                  </div>
                  <p v-if="!summary.byPaymentMethod.length" class="py-6 text-center text-sm text-muted">
                    No hay ventas completadas para esta fecha.
                  </p>
                </div>
                <div class="hidden overflow-x-auto md:block">
                  <table class="w-full text-left text-sm">
                    <thead>
                      <tr class="border-b border-default text-muted">
                        <th class="py-3 pr-4 font-medium">
                          Medio
                        </th>
                        <th class="py-3 pr-4 font-medium">
                          Ventas
                        </th>
                        <th class="py-3 pr-4 font-medium">
                          Total
                        </th>
                        <th class="py-3 pr-4 font-medium">
                          ARCA
                        </th>
                        <th class="py-3 pr-4 font-medium">
                          No facturado
                        </th>
                        <th class="py-3 font-medium">
                          Con error
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr v-for="item in summary.byPaymentMethod" :key="item.paymentMethod" class="border-b border-default last:border-0">
                        <td class="py-3 pr-4 font-medium text-highlighted">
                          {{ methodLabels[item.paymentMethod] }}
                        </td>
                        <td class="py-3 pr-4 tabular-nums">
                          {{ item.count }}
                        </td>
                        <td class="py-3 pr-4 tabular-nums">
                          {{ currency(item.total) }}
                        </td>
                        <td class="py-3 pr-4 tabular-nums">
                          {{ currency(item.issuedTotal) }}
                        </td>
                        <td class="py-3 pr-4 tabular-nums">
                          {{ currency(item.notInvoicedTotal) }}
                        </td>
                        <td class="py-3 tabular-nums">
                          {{ currency(item.errorTotal) }}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </UCard>

              <UCard>
                <template #header>
                  <h2 class="font-semibold text-highlighted">
                    Arqueo de efectivo
                  </h2>
                </template>
                <div class="space-y-4">
                  <div class="flex flex-wrap justify-between gap-x-3 gap-y-1 text-sm">
                    <span class="min-w-0 text-muted">Efectivo esperado</span>
                    <span class="break-words font-semibold tabular-nums text-highlighted">{{ currency(expectedCash) }}</span>
                  </div>
                  <UFormField label="Efectivo contado">
                    <UInput
                      v-model.number="countedCash"
                      type="number"
                      min="0"
                      step="0.01"
                      inputmode="decimal"
                      class="w-full text-base tabular-nums sm:text-sm"
                    />
                  </UFormField>
                  <div v-if="cashDifference !== null" class="flex flex-wrap justify-between gap-x-3 gap-y-1 border-t border-default pt-4">
                    <span class="min-w-0 text-sm text-muted">Diferencia / desvío</span>
                    <span :class="['break-words font-bold tabular-nums', cashDifference === 0 ? 'text-success' : cashDifference > 0 ? 'text-primary' : 'text-error']">
                      {{ currency(cashDifference) }}
                    </span>
                  </div>
                  <div class="space-y-1 border-t border-default pt-4 text-sm text-muted">
                    <p class="break-words">
                      Anulaciones: {{ summary.totals.cancelledCount }} · {{ currency(summary.totals.cancelledTotal) }}
                    </p>
                    <p class="break-words">
                      Devoluciones: {{ summary.totals.refundCount }} · {{ currency(summary.totals.refundTotal) }}
                    </p>
                  </div>
                </div>
              </UCard>
            </section>
          </template>
        </template>
      </main>
    </template>
  </UDashboardPanel>
</template>

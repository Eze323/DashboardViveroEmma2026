<script setup lang="ts">
import type { SaleCatalogProduct, SaleDraft, SaleDraftCustomer, SaleDraftLine } from '~/stores/salesDraft'
import { useSalesDraftStore } from '~/stores/salesDraft'

interface CustomerOption {
  label: string
  value: string
}

const props = defineProps<{
  customers: CustomerOption[]
  canIssueInvoice: boolean
  allowNewCustomer?: boolean
  isEditing?: boolean
}>()

const emit = defineEmits<{
  'pause-navigate': [path: string]
}>()

const { isManagerOrAdmin } = useAuthSession()
const draft = defineModel<SaleDraft>({ required: true })
const store = useSalesDraftStore()
const toast = useToast()
const searchInput = ref('')
const search = ref('')
const searchErrorMessage = ref('')
const productRequest = ref(0)
const customerModalOpen = ref(false)
const customerForm = reactive<SaleDraftCustomer>({ nombre: '', email: '', telefono: '', taxId: '', ivaCondition: '', fiscalAddress: '' })
const ivaConditionOptions = ['Consumidor Final', 'Responsable Inscripto', 'Monotributista', 'IVA Exento', 'IVA No Alcanzado', 'Monotributo Social']
const paymentMethods = [
  { label: 'Efectivo', value: 'cash', icon: 'i-lucide-banknote' },
  { label: 'Transferencia', value: 'transfer', icon: 'i-lucide-arrow-left-right' },
  { label: 'Tarjeta', value: 'card', icon: 'i-lucide-credit-card' },
  { label: 'Otro', value: 'other', icon: 'i-lucide-ellipsis' }
] satisfies Array<{ label: string, value: SaleDraft['paymentMethod'], icon: string }>
const customerOptions = computed(() => [
  ...props.customers,
  ...(draft.value.newCustomer
    ? [{ label: draft.value.newCustomer.nombre, value: 'new-customer' }]
    : [])
])

watch(() => props.canIssueInvoice, (canIssueInvoice) => {
  if (!canIssueInvoice) draft.value.requestInvoice = false
}, { immediate: true })

function selectCustomer(value: unknown) {
  draft.value.customerId = String(value)
  if (draft.value.customerId !== 'new-customer') draft.value.newCustomer = undefined
}

function selectSaleStatus(value: unknown) {
  if (value !== 'Completada' && value !== 'Pendiente') return
  draft.value.status = value
  if (value === 'Pendiente') draft.value.requestInvoice = false
}

function openCustomerForm() {
  customerForm.nombre = ''
  customerForm.email = ''
  customerForm.telefono = ''
  customerForm.taxId = ''
  customerForm.ivaCondition = ''
  customerForm.fiscalAddress = ''
  customerModalOpen.value = true
}

function selectNewCustomer() {
  const nombre = customerForm.nombre.trim()
  if (!nombre) return
  draft.value.newCustomer = {
    nombre,
    email: customerForm.email.trim(),
    telefono: customerForm.telefono.trim(),
    taxId: customerForm.taxId?.trim(),
    ivaCondition: customerForm.ivaCondition?.trim(),
    fiscalAddress: customerForm.fiscalAddress?.trim()
  }
  draft.value.customerId = 'new-customer'
  customerModalOpen.value = false
}

watchDebounced(searchInput, async (value) => {
  search.value = value.trim()
  searchErrorMessage.value = ''
  const request = ++productRequest.value
  try {
    await store.searchProducts(search.value)
  } catch (error) {
    if (request === productRequest.value) {
      searchErrorMessage.value = error instanceof Error ? error.message : 'No se pudieron buscar productos.'
    }
  }
}, { debounce: 250 })

function currency(value: number): string {
  return new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' }).format(value)
}

function productFor(line: SaleDraftLine): SaleCatalogProduct | undefined {
  return store.productFor(line.productId)
}

function lineSubtotal(line: SaleDraftLine): number {
  return store.priceFor(line.productId, line.size) * line.quantity
}

async function addProduct(product: SaleCatalogProduct) {
  try {
    await store.addProduct(product)
    searchInput.value = ''
    search.value = ''
    store.searchResults = []
  } catch (error) {
    toast.add({
      title: 'No se pudo agregar el producto',
      description: error instanceof Error ? error.message : 'Inténtalo nuevamente.',
      color: 'error'
    })
  }
}

function removeLine(lineId: string) {
  store.removeLine(lineId)
}

function clearProductSearch(): void {
  searchInput.value = ''
  search.value = ''
  store.searchResults = []
}

function addQuantity(line: SaleDraftLine) {
  const product = productFor(line)
  if (product && store.availableStock(product.id) > 0) {
    store.setQuantity(line.id, line.quantity + 1)
  }
}
</script>

<template>
  <div class="space-y-4">
    <section class="grid gap-3 sm:grid-cols-2">
      <UFormField
        label="Cliente"
      >
        <div class="flex gap-2">
          <USelect
            :model-value="draft.customerId"
            :items="customerOptions"
            class="w-full text-base sm:text-sm"
            @update:model-value="selectCustomer"
          />
          <UButton
            v-if="props.allowNewCustomer"
            icon="i-lucide-user-plus"
            label="Nuevo"
            color="neutral"
            variant="subtle"
            class="min-h-11 shrink-0"
            @click="openCustomerForm"
          />
        </div>
        <p v-if="draft.newCustomer && draft.customerId === 'new-customer'" class="mt-1 text-xs text-muted">
          Si ya existe un cliente con ese nombre, se usará el registro existente.
        </p>
      </UFormField>
      <UFormField label="Fecha de venta" required>
        <UInput v-model="draft.date" type="date" class="w-full text-base sm:text-sm" />
      </UFormField>
      <UFormField label="Vendedor" required>
        <UInput
          v-model="draft.seller"
          maxlength="255"
          :disabled="!props.isEditing"
          class="w-full text-base sm:text-sm"
        />
      </UFormField>
      <UFormField label="Estado">
        <USelect
          :model-value="draft.status"
          :items="['Completada', 'Pendiente']"
          class="w-full text-base sm:text-sm"
          @update:model-value="selectSaleStatus"
        />
      </UFormField>
    </section>

    <UModal
      v-model:open="customerModalOpen"
      title="Agregar cliente a la venta"
      :ui="{ content: 'max-md:inset-x-0 max-md:top-auto max-md:bottom-0 max-md:left-0 max-md:w-full max-md:!max-w-none max-md:translate-x-0 max-md:translate-y-0 max-md:rounded-t-2xl max-md:rounded-b-none max-h-[92dvh] overflow-y-auto sm:max-w-lg' }"
    >
      <template #body>
        <div class="space-y-4">
          <UFormField
            label="Nombre"
            required
          >
            <UInput
              v-model="customerForm.nombre"
              maxlength="255"
              required
              autofocus
              class="w-full text-base sm:text-sm"
            />
          </UFormField>
          <UFormField label="Correo electrónico">
            <UInput
              v-model="customerForm.email"
              type="email"
              maxlength="255"
              class="w-full text-base sm:text-sm"
            />
          </UFormField>
          <UFormField label="Teléfono">
            <UInput
              v-model="customerForm.telefono"
              type="tel"
              inputmode="tel"
              maxlength="20"
              class="w-full text-base sm:text-sm"
            />
          </UFormField>
          <UFormField label="CUIT / DNI">
            <UInput
              v-model="customerForm.taxId"
              inputmode="numeric"
              maxlength="20"
              class="w-full text-base sm:text-sm"
            />
          </UFormField>
          <UFormField label="Condición frente al IVA">
            <USelect
              v-model="customerForm.ivaCondition"
              :items="ivaConditionOptions"
              placeholder="Selecciona una condición"
              class="w-full text-base sm:text-sm"
            />
          </UFormField>
          <UFormField label="Domicilio fiscal">
            <UInput
              v-model="customerForm.fiscalAddress"
              maxlength="500"
              class="w-full text-base sm:text-sm"
            />
          </UFormField>
          <p class="text-sm text-muted">
            Se guardará junto con la venta. Si ya existe un cliente con ese nombre, no se duplicará.
          </p>
          <div class="grid grid-cols-2 gap-2 border-t border-default pt-4">
            <UButton
              label="Cancelar"
              color="neutral"
              variant="subtle"
              class="min-h-11"
              @click="customerModalOpen = false"
            />
            <UButton
              label="Usar cliente"
              :disabled="!customerForm.nombre.trim()"
              class="min-h-11"
              @click="selectNewCustomer"
            />
          </div>
        </div>
      </template>
    </UModal>

    <section class="space-y-3">
      <div>
        <h3 class="font-semibold text-highlighted">
          Buscar productos
        </h3>
        <p class="mt-1 text-xs text-muted">
          Busca por nombre o SKU. El stock es compartido entre los tamaños de maceta.
        </p>
      </div>

      <UInput
        v-model="searchInput"
        icon="i-lucide-search"
        placeholder="Buscar planta o SKU..."
        aria-label="Buscar productos para la venta"
        class="w-full text-base sm:text-sm"
      >
        <template v-if="searchInput" #trailing>
          <UButton
            icon="i-lucide-x"
            color="neutral"
            variant="ghost"
            size="sm"
            aria-label="Limpiar búsqueda de productos"
            class="touch-manipulation"
            @click="clearProductSearch"
          />
        </template>
      </UInput>

      <UAlert
        v-if="searchErrorMessage"
        color="error"
        :description="searchErrorMessage"
        title="Error al buscar productos"
      />
      <div v-else-if="store.searchLoading" class="py-3 text-center text-sm text-muted">
        Buscando productos...
      </div>
      <div v-else-if="search.length >= 2 && !store.searchResults.length" class="space-y-3 rounded-xl border border-dashed border-default p-4 text-center text-sm text-muted">
        <p>+ No se encontraron productos publicados para esa búsqueda.</p>
        <div v-if="isManagerOrAdmin" class="flex flex-wrap justify-center gap-2">
          <UButton
            label="Pausar venta y crear/editar producto"
            icon="i-lucide-flower-2"
            color="primary"
            variant="subtle"
            size="sm"
            @click="emit('pause-navigate', '/admin/productos')"
          />
          <UButton
            label="Pausar e ir a reposición"
            icon="i-lucide-package-plus"
            color="neutral"
            variant="subtle"
            size="sm"
            @click="emit('pause-navigate', '/dashboard/inventory/replenish')"
          />
        </div>
      </div>
      <div v-if="isManagerOrAdmin && store.searchResults.length" class="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-elevated/50 px-3 py-2 text-xs text-muted">
        <span>¿Falta una planta o necesitas ajustar stock/precio?</span>
        <div class="flex gap-2">
          <UButton
            label="Ir a Productos"
            size="xs"
            color="neutral"
            variant="ghost"
            icon="i-lucide-external-link"
            @click="emit('pause-navigate', '/admin/productos')"
          />
          <UButton
            label="Reponer stock"
            size="xs"
            color="neutral"
            variant="ghost"
            icon="i-lucide-package-plus"
            @click="emit('pause-navigate', '/dashboard/inventory/replenish')"
          />
        </div>
      </div>
      <div v-if="store.searchResults.length" class="max-h-64 space-y-2 overflow-y-auto">
        <button
          v-for="product in store.searchResults"
          :key="product.id"
          type="button"
          class="flex min-h-16 w-full items-center gap-3 rounded-xl border border-default bg-default p-3 text-left transition hover:border-primary hover:bg-elevated disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="product.stock < 1"
          @click="addProduct(product)"
        >
          <img
            v-if="product.imageUrl"
            :src="product.imageUrl"
            :alt="product.nombre"
            class="size-12 shrink-0 rounded-lg object-cover"
            loading="lazy"
          >
          <div v-else class="flex size-12 shrink-0 items-center justify-center rounded-lg bg-elevated text-muted">
            <UIcon name="i-lucide-flower-2" class="size-6" />
          </div>
          <div class="min-w-0 flex-1">
            <p class="truncate text-sm font-semibold text-highlighted">
              {{ product.nombre }}
            </p>
            <p class="text-xs text-muted tabular-nums">
              {{ product.sku }} · {{ product.stock }} disponibles
            </p>
          </div>
          <div class="shrink-0 text-right">
            <p class="text-sm font-semibold text-highlighted tabular-nums">
              {{ currency(product.precio) }}
            </p>
            <span :class="['text-xs', product.stock > 0 ? 'text-primary' : 'text-muted']">
              {{ product.stock > 0 ? 'Agregar' : 'Sin stock' }}
            </span>
          </div>
        </button>
      </div>
    </section>

    <section class="space-y-3 rounded-xl border border-default p-3 sm:p-4">
      <div class="flex items-center justify-between gap-3">
        <div>
          <h3 class="font-semibold text-highlighted">
            Carrito
          </h3>
          <p class="text-xs text-muted">
            {{ store.itemCount }} {{ store.itemCount === 1 ? 'unidad' : 'unidades' }}
          </p>
        </div>
        <UButton
          v-if="draft.lines.length"
          label="Vaciar"
          icon="i-lucide-trash-2"
          color="error"
          variant="ghost"
          class="min-h-10"
          @click="store.clearLines"
        />
      </div>

      <div v-if="!draft.lines.length" class="rounded-xl border border-dashed border-default bg-elevated/30 px-4 py-8 text-center">
        <UIcon name="i-lucide-shopping-cart" class="mx-auto size-9 text-muted" />
        <p class="mt-2 text-sm font-medium text-highlighted">
          El carrito está vacío
        </p>
        <p class="mt-1 text-xs text-muted">
          Busca una planta y agrégala para comenzar la venta.
        </p>
      </div>

      <div v-for="line in draft.lines" :key="line.id" class="space-y-3 rounded-xl bg-elevated/40 p-3">
        <div class="flex items-start gap-3">
          <img
            v-if="productFor(line)?.imageUrl"
            :src="productFor(line)?.imageUrl"
            :alt="productFor(line)?.nombre ?? 'Producto'"
            class="size-12 shrink-0 rounded-lg object-cover"
            loading="lazy"
          >
          <div v-else class="flex size-12 shrink-0 items-center justify-center rounded-lg bg-default text-muted">
            <UIcon name="i-lucide-flower-2" class="size-6" />
          </div>
          <div class="min-w-0 flex-1">
            <p class="truncate text-sm font-semibold text-highlighted">
              {{ productFor(line)?.nombre ?? `Producto ${line.productId}` }}
            </p>
            <p class="text-xs text-muted tabular-nums">
              SKU {{ productFor(line)?.sku || '—' }} · {{ productFor(line)?.stock ?? 0 }} en stock
            </p>
          </div>
          <UButton
            icon="i-lucide-trash-2"
            color="error"
            variant="ghost"
            aria-label="Quitar producto del carrito"
            class="min-h-10 min-w-10"
            @click="removeLine(line.id)"
          />
        </div>

        <div class="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
          <UFormField label="Tamaño de maceta" required>
            <USelect
              :model-value="line.size"
              :items="store.variantsFor(line.productId).map(variant => ({ label: `${variant.size} · ${currency(variant.price)}`, value: variant.size }))"
              placeholder="Selecciona un tamaño"
              class="w-full text-base sm:text-sm"
              @update:model-value="store.setLineSize(line.id, String($event))"
            />
          </UFormField>
          <UFormField label="Cantidad">
            <div class="flex min-h-10 items-center gap-2">
              <UButton
                icon="i-lucide-minus"
                color="neutral"
                variant="outline"
                aria-label="Disminuir cantidad"
                class="min-h-10 min-w-10"
                :disabled="line.quantity <= 1"
                @click="store.setQuantity(line.id, line.quantity - 1)"
              />
              <span class="min-w-8 text-center text-sm font-semibold tabular-nums">{{ line.quantity }}</span>
              <UButton
                icon="i-lucide-plus"
                color="neutral"
                variant="outline"
                aria-label="Aumentar cantidad"
                class="min-h-10 min-w-10"
                :disabled="store.availableStock(line.productId) <= 0"
                @click="addQuantity(line)"
              />
            </div>
          </UFormField>
        </div>

        <div class="flex items-center justify-between border-t border-default pt-2 text-sm">
          <span class="text-muted tabular-nums">
            {{ currency(store.priceFor(line.productId, line.size)) }} c/u
          </span>
          <span class="font-semibold text-highlighted tabular-nums">
            {{ currency(lineSubtotal(line)) }}
          </span>
        </div>
        <p v-if="store.availableStock(line.productId) === 0 && draft.status === 'Completada'" class="text-xs font-medium text-error">
          Se alcanzó el stock disponible para este producto.
        </p>
      </div>

      <UAlert
        v-if="store.hasStockIssues"
        color="warning"
        title="Stock insuficiente"
        description="La venta no se puede completar con las cantidades seleccionadas. El stock se vuelve a validar al guardar."
      />
      <UAlert
        v-if="store.hasUnpricedLines"
        color="warning"
        title="Falta elegir un tamaño"
        description="Selecciona una medida con precio para cada producto antes de guardar."
      />
    </section>

    <section class="sticky bottom-0 z-20 -mx-3 space-y-3 rounded-t-2xl border border-primary/30 bg-default/95 p-3 shadow-xl backdrop-blur-md md:static md:mx-0 md:rounded-xl md:border-primary/20 md:bg-primary/5 md:p-4 md:shadow-none">
      <div class="space-y-2">
        <h3 class="text-sm font-semibold text-highlighted">
          Medio de pago
        </h3>
        <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <button
            v-for="method in paymentMethods"
            :key="method.value"
            type="button"
            :aria-pressed="draft.paymentMethod === method.value"
            :class="[
              'flex min-h-[52px] items-center justify-center gap-2 rounded-xl border px-2 text-sm font-medium touch-manipulation',
              draft.paymentMethod === method.value
                ? 'border-primary bg-primary/10 text-primary'
                : 'border-default bg-default text-muted'
            ]"
            @click="draft.paymentMethod = method.value"
          >
            <UIcon :name="method.icon" class="size-4 shrink-0" />
            <span>{{ method.label }}</span>
          </button>
        </div>
      </div>

      <div v-if="!props.isEditing && props.canIssueInvoice" class="border-t border-default pt-2">
        <UCheckbox
          v-model="draft.requestInvoice"
          label="Emitir factura ARCA al cobrar"
          class="min-h-11"
          :disabled="draft.status !== 'Completada'"
        />
        <p v-if="draft.status === 'Pendiente'" class="text-xs text-muted">
          Completa la venta para habilitar la emisión de la factura.
        </p>
        <p v-else class="text-xs text-muted">
          {{ draft.requestInvoice ? 'Se solicitará el CAE a ARCA al guardar.' : 'Sin factura electrónica; podrás emitirla desde el historial.' }}
        </p>
      </div>
      <div v-else-if="!props.canIssueInvoice" class="border-t border-default pt-2 text-xs text-muted">
        Solo administradores y encargados pueden solicitar factura electrónica.
      </div>

      <div class="flex items-center justify-between gap-3 border-t border-primary/20 pt-3">
        <div>
          <p class="text-xs text-muted">
            {{ store.itemCount }} {{ store.itemCount === 1 ? 'artículo' : 'artículos' }}
          </p>
          <p class="font-semibold text-highlighted">
            Total de la venta
          </p>
        </div>
        <span class="text-2xl font-bold tabular-nums text-primary">
          {{ currency(store.subtotal) }}
        </span>
      </div>
      <p class="text-xs text-muted">
        El precio final se confirma nuevamente en el servidor al guardar.
      </p>
    </section>
  </div>
</template>

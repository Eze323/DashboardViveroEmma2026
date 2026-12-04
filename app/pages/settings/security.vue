<script setup lang="ts">
import * as z from 'zod'
import type { FormError, FormSubmitEvent } from '@nuxt/ui'

const toast = useToast()
const isSubmitting = ref(false)

const passwordSchema = z.object({
  current: z.string().min(1, 'Ingresa tu contraseña actual'),
  next: z.string().min(12, 'La nueva contraseña debe tener al menos 12 caracteres'),
  confirm: z.string().min(12, 'Confirma tu nueva contraseña')
})

type PasswordSchema = z.output<typeof passwordSchema>

const password = reactive<Partial<PasswordSchema>>({
  current: '',
  next: '',
  confirm: ''
})

const validate = (state: Partial<PasswordSchema>): FormError[] => {
  const errors: FormError[] = []
  if (state.current && state.next && state.current === state.next) {
    errors.push({ name: 'next', message: 'La nueva contraseña debe ser distinta a la actual' })
  }
  if (state.next && state.confirm && state.next !== state.confirm) {
    errors.push({ name: 'confirm', message: 'Las contraseñas no coinciden' })
  }
  return errors
}

async function onSubmit(event: FormSubmitEvent<PasswordSchema>) {
  if (isSubmitting.value) return
  isSubmitting.value = true
  try {
    await $fetch('/api/auth/change-password', {
      method: 'POST',
      body: {
        currentPassword: event.data.current,
        newPassword: event.data.next
      }
    })
    password.current = ''
    password.next = ''
    password.confirm = ''
    toast.add({
      title: 'Contraseña actualizada',
      description: 'Se cerraron las sesiones previas y tu sesión actual fue renovada.',
      color: 'success'
    })
  } catch (error: unknown) {
    const err = error as { data?: { statusMessage?: string }, statusMessage?: string }
    toast.add({
      title: 'No se pudo cambiar la contraseña',
      description: err.data?.statusMessage || err.statusMessage || 'Verifica los datos e inténtalo nuevamente.',
      color: 'error'
    })
  } finally {
    isSubmitting.value = false
  }
}
</script>

<template>
  <UPageCard
    title="Cambiar contraseña"
    description="Al actualizar tu clave, todas las sesiones anteriores quedarán invalidadas automáticamente."
    variant="subtle"
  >
    <UForm
      :schema="passwordSchema"
      :state="password"
      :validate="validate"
      class="flex max-w-sm flex-col gap-4"
      @submit="onSubmit"
    >
      <UFormField label="Contraseña actual" name="current" required>
        <UInput
          v-model="password.current"
          type="password"
          autocomplete="current-password"
          placeholder="Tu contraseña actual"
          class="w-full"
        />
      </UFormField>

      <UFormField label="Nueva contraseña" name="next" required>
        <UInput
          v-model="password.next"
          type="password"
          autocomplete="new-password"
          placeholder="Mínimo 12 caracteres"
          class="w-full"
        />
      </UFormField>

      <UFormField label="Repetir nueva contraseña" name="confirm" required>
        <UInput
          v-model="password.confirm"
          type="password"
          autocomplete="new-password"
          placeholder="Repite la nueva contraseña"
          class="w-full"
        />
      </UFormField>

      <UButton
        label="Actualizar contraseña"
        icon="i-lucide-check"
        class="w-fit"
        type="submit"
        :loading="isSubmitting"
      />
    </UForm>
  </UPageCard>
</template>

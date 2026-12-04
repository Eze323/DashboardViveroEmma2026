import { isIP } from 'node:net'
import { getHeader, readFormData } from 'h3'
import { z } from 'zod'
import { requireRole } from '../../utils/auth'
import { getServerEnvironment } from '../../utils/server-environment'
import { isValidHttpsImageUrl } from '../../utils/image-url'

const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const MAX_BASE64_IMAGE_CHARS = Math.ceil(MAX_IMAGE_BYTES / 3) * 4
const MAX_MULTIPART_BYTES = MAX_IMAGE_BYTES + 64 * 1024
const supportedImageMimeTypes = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']

interface ImgbbUploadResponse {
  data?: {
    url?: string
    display_url?: string
    thumb?: string
    medium?: string
  }
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  const chunkSize = 0x8000
  let binary = ''
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

function isSupportedImageBytes(buffer: ArrayBuffer): boolean {
  const bytes = new Uint8Array(buffer)
  if (bytes.length < 12) return false

  const isPng = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47
  const isJpeg = bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF
  const isGif = bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38
  const isWebp = bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50

  return isPng || isJpeg || isGif || isWebp
}

function isValidBase64Image(value: string): boolean {
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) return false
  try {
    const binary = atob(value)
    if (binary.length > MAX_IMAGE_BYTES) return false
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
    return isSupportedImageBytes(bytes.buffer)
  } catch {
    return false
  }
}

function isSafeExternalHttpsUrl(rawUrl: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return false
  }
  if (!isValidHttpsImageUrl(rawUrl)) return false
  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (isIP(hostname) || !hostname.includes('.')) return false
  if (
    hostname === 'localhost'
    || hostname.endsWith('.local')
    || hostname.endsWith('.localhost')
    || hostname.endsWith('.internal')
    || hostname.endsWith('.test')
  ) {
    return false
  }
  return true
}

const imgbbUploadSchema = z.object({
  image: z.string().trim().min(1).optional(),
  url: z.string().url().max(2048).optional(),
  source: z.enum(['upload', 'url']).optional()
})

export default defineEventHandler(async (event) => {
  requireRole(event, 'admin', 'encargado')

  const contentLengthHeader = getHeader(event, 'content-length')
  if (contentLengthHeader !== undefined) {
    const contentLength = Number(contentLengthHeader)
    if (!Number.isSafeInteger(contentLength) || contentLength < 0) {
      throw createError({ statusCode: 400, statusMessage: 'El tamaño de la solicitud no es válido.' })
    }
    if (contentLength > MAX_MULTIPART_BYTES) {
      throw createError({ statusCode: 413, statusMessage: 'La imagen supera el máximo permitido de 5 MB.' })
    }
  }

  const config = useRuntimeConfig(event)
  const environment = getServerEnvironment()
  const apiKey = config.imgbbApiKey
    || environment.NUXT_IMGBB_API_KEY
    || environment.IMGBB_API_KEY

  if (!apiKey) {
    throw createError({
      statusCode: 503,
      statusMessage: 'La carga de imágenes no está configurada en el servidor.'
    })
  }

  const form = await readFormData(event)
  const rawImage = form.get('image')
  const rawUrl = form.get('url')
  const source = String(form.get('source') ?? 'upload')

  let base64Image: string | undefined
  if (typeof rawImage === 'string') {
    if (rawImage.length > MAX_BASE64_IMAGE_CHARS) {
      throw createError({ statusCode: 413, statusMessage: 'La imagen supera el máximo permitido de 5 MB.' })
    }
    if (!isValidBase64Image(rawImage)) {
      throw createError({ statusCode: 400, statusMessage: 'El contenido debe ser una imagen PNG, JPG, GIF o WEBP válida.' })
    }
    base64Image = rawImage
  } else if (rawImage && typeof (rawImage as { arrayBuffer?: () => Promise<ArrayBuffer> }).arrayBuffer === 'function') {
    const fileLike = rawImage as { size?: number, type?: string, arrayBuffer: () => Promise<ArrayBuffer> }
    if (typeof fileLike.size === 'number' && fileLike.size > MAX_IMAGE_BYTES) {
      throw createError({ statusCode: 413, statusMessage: 'La imagen supera el máximo permitido de 5 MB.' })
    }
    if (fileLike.type && !supportedImageMimeTypes.includes(fileLike.type)) {
      throw createError({ statusCode: 400, statusMessage: 'El archivo debe ser PNG, JPG, GIF o WEBP.' })
    }
    const buffer = await fileLike.arrayBuffer()
    if (buffer.byteLength > MAX_IMAGE_BYTES) {
      throw createError({ statusCode: 413, statusMessage: 'La imagen supera el máximo permitido de 5 MB.' })
    }
    if (!isSupportedImageBytes(buffer)) {
      throw createError({ statusCode: 400, statusMessage: 'El archivo debe ser una imagen PNG, JPG, GIF o WEBP válida.' })
    }
    base64Image = arrayBufferToBase64(buffer)
  }

  let payload: z.infer<typeof imgbbUploadSchema>
  try {
    payload = imgbbUploadSchema.parse({
      image: base64Image,
      url: typeof rawUrl === 'string' ? rawUrl.trim() : undefined,
      source: source === 'url' ? 'url' : 'upload'
    })
  } catch (error) {
    if (error instanceof z.ZodError) {
      throw createError({ statusCode: 400, statusMessage: 'Los datos de la imagen no son válidos.' })
    }
    throw error
  }

  if (!payload.image && !payload.url) {
    throw createError({
      statusCode: 400,
      statusMessage: 'No se recibió ninguna imagen o URL válida para subir.'
    })
  }

  if (payload.source === 'url' && payload.url && !isSafeExternalHttpsUrl(payload.url)) {
    throw createError({
      statusCode: 400,
      statusMessage: 'La URL de la imagen debe usar HTTPS y apuntar a un dominio público.'
    })
  }

  const requestBody = new URLSearchParams({
    key: apiKey,
    ...(payload.source === 'url' && payload.url ? { image: payload.url } : {}),
    ...(payload.source !== 'url' && payload.image ? { image: payload.image } : {})
  })

  let response: ImgbbUploadResponse
  try {
    response = await $fetch<ImgbbUploadResponse>('https://api.imgbb.com/1/upload', {
      method: 'POST',
      body: requestBody,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded'
      }
    })
  } catch (error) {
    console.error('Error al subir imagen a ImgBB:', error)
    throw createError({
      statusCode: 502,
      statusMessage: 'No se pudo subir la imagen al proveedor externo.'
    })
  }

  if (!response.data?.url) {
    throw createError({
      statusCode: 502,
      statusMessage: 'La respuesta del servidor de imágenes no incluyó una URL válida.'
    })
  }

  return {
    success: true,
    data: {
      url: response.data.url,
      displayUrl: response.data.display_url ?? response.data.url,
      thumb: response.data.thumb ?? response.data.url,
      medium: response.data.medium ?? response.data.url
    }
  }
})

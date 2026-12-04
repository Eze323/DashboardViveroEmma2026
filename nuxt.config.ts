// https://nuxt.com/docs/api/configuration/nuxt-config
const environment = (globalThis as typeof globalThis & {
  process?: { env?: Record<string, string | undefined> }
}).process?.env ?? {}
const isProduction = environment.NODE_ENV === 'production'

export default defineNuxtConfig({
  modules: [
    '@nuxt/eslint',
    '@nuxt/ui',
    '@vueuse/nuxt',
    '@pinia/nuxt',
    'pinia-plugin-persistedstate/nuxt',
    '@vite-pwa/nuxt'
  ],

  devtools: {
    enabled: true
  },

  css: ['~/assets/css/main.css'],

  runtimeConfig: {
    jwtSecret: environment.NUXT_JWT_SECRET ?? environment.JWT_SECRET ?? '',
    databaseUrl: environment.NUXT_DATABASE_URL ?? environment.DATABASE_URL ?? environment.DIRECT_URL ?? '',
    imgbbApiKey: environment.NUXT_IMGBB_API_KEY ?? environment.IMGBB_API_KEY ?? ''
  },

  routeRules: {
    '/**': {
      headers: {
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'strict-origin-when-cross-origin',
        'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Content-Security-Policy': 'frame-ancestors \'none\'; base-uri \'self\'; form-action \'self\'',
        ...(isProduction ? { 'Strict-Transport-Security': 'max-age=31536000' } : {})
      }
    },
    '/api/**': {
      headers: {
        'Cache-Control': 'no-store'
      }
    },
    '/products': {
      redirect: '/admin/productos'
    }
  },

  compatibilityDate: '2026-06-30',

  nitro: {
    preset: 'netlify'
  },

  eslint: {
    config: {
      stylistic: {
        commaDangle: 'never',
        braceStyle: '1tbs'
      }
    }
  },

  pwa: {
    registerType: 'autoUpdate',
    manifest: {
      name: 'Dashboard Vivero Emma',
      short_name: 'Vivero Emma',
      description: 'Gestión de Inventario y Ventas Vivero Emma',
      theme_color: '#059669',
      background_color: '#ffffff',
      display: 'standalone',
      orientation: 'portrait',
      lang: 'es',
      start_url: '/',
      scope: '/',
      icons: [
        {
          src: '/android-chrome-192x192.png',
          sizes: '192x192',
          type: 'image/png'
        },
        {
          src: '/android-chrome-512x512.png',
          sizes: '512x512',
          type: 'image/png'
        },
        {
          src: '/android-chrome-512x512.png',
          sizes: '512x512',
          type: 'image/png',
          purpose: 'maskable'
        }
      ]
    },
    workbox: {
      navigateFallback: undefined,
      globPatterns: ['**/*.{js,css,html,png,svg,ico,woff,woff2}'],
      runtimeCaching: [
        {
          urlPattern: ({ request }) => request.destination === 'style' || request.destination === 'script' || request.destination === 'worker',
          handler: 'StaleWhileRevalidate',
          options: {
            cacheName: 'static-resources',
            expiration: {
              maxEntries: 100,
              maxAgeSeconds: 60 * 60 * 24 * 30
            }
          }
        },
        {
          urlPattern: ({ request }) => request.destination === 'image' || request.destination === 'font',
          handler: 'StaleWhileRevalidate',
          options: {
            cacheName: 'images-and-fonts',
            expiration: {
              maxEntries: 100,
              maxAgeSeconds: 60 * 60 * 24 * 60
            }
          }
        },
        {
          urlPattern: ({ url }) => url.pathname.startsWith('/api/'),
          handler: 'NetworkOnly'
        }
      ]
    },
    client: {
      installPrompt: true
    },
    devOptions: {
      enabled: true,
      type: 'module'
    }
  }
})

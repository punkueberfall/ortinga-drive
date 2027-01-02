/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

const isDemoBuild = process.env.VITE_DEMO_MODE === '1';

export default defineConfig({
  base: process.env.VITE_BASE_PATH || '/',
  define: {
    'import.meta.env.VITE_APP_BUILD': JSON.stringify(
      (
        process.env.CF_PAGES_COMMIT_SHA ||
        process.env.WORKERS_CI_COMMIT_SHA ||
        process.env.GITHUB_SHA
      )?.slice(0, 8) ?? new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC',
    ),
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      disable: isDemoBuild,
      // 'prompt': never reload on its own (would interrupt a drive), see UpdatePrompt.
      registerType: 'prompt',
      // Critical behind Cloudflare Access so Chrome sends the CF_Authorization cookie for manifest.webmanifest
      useCredentials: true,
      includeAssets: ['favicon.svg', 'icon-192.png', 'icon-512.png', 'icon-192.svg', 'icon-512.svg'],
      workbox: {
        importScripts: ['/offline-map.js'],
        // Navigations to /api (login redirect) and /cdn-cgi (where Cloudflare Access finishes the
        // login) must reach the network, not the cached app shell.
        navigateFallbackDenylist: [/^\/api\//, /^\/cdn-cgi\//],
      },
      manifest: {
        id: '/',
        name: 'Ortinga Drive',
        short_name: 'Ortinga Drive',
        description:
          'Persönlicher EV-Routenplaner mit Physik-Verbrauchsmodell, Wetter, Wind, Höhenprofil & Ladekurve',
        theme_color: '#1e2125',
        background_color: '#1e2125',
        display: 'standalone',
        orientation: 'any',
        lang: 'de',
        icons: [
          {
            src: '/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
    }),
  ],
  build: {
    manifest: process.env.BUNDLE_REPORT === '1',
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-maplibre': ['maplibre-gl'],
          'vendor-react': ['react', 'react-dom', 'lucide-react'],
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:8787',
        changeOrigin: true,
      },
    },
  },
  test: {
    exclude: ['**/node_modules/**', '**/dist/**', '**/.{idea,git,cache,output,temp}/**', 'e2e/**'],
    coverage: {
      provider: 'v8',
      // Logic layers only; React views are covered by browser tests, not unit coverage.
      include: ['shared/**', 'server/**', 'src/lib/**', 'src/features/**', 'src/state/**'],
      reporter: ['text-summary', 'html'],
      // Ratchet: raise these when coverage grows, never lower them. Set anew for vitest 5, which
      // counts branches and functions differently.
      thresholds: { statements: 59, branches: 52, functions: 59, lines: 61 },
    },
  },
});

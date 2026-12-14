import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Endereços vêm do `npm run up` da cópia: BALCAO_WEB_PORT (porta do front) e
// BALCAO_API_URL (API da mesma cópia). O front chama sempre /api relativo e o proxy
// leva para a API certa, então não há CORS nem conflito entre cópias.
const port = Number(process.env.BALCAO_WEB_PORT || 5173)
const apiUrl = process.env.BALCAO_API_URL || 'http://127.0.0.1:4000'

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port,
    strictPort: true,
    proxy: {
      '/api': { target: apiUrl },
    },
  },
})

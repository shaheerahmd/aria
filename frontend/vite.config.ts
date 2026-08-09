import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // proxy instead of a CORS dep on the backend
  server: { proxy: { '/api': 'http://localhost:3001' } },
})

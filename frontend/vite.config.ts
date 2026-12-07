import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')

  return {
    plugins: [react()],
    server: {
      // Dev only: send API calls (/api/...) to the backend, so the browser sees
      // one origin (no CORS) and the refresh cookie (path /api/v1/auth) works.
      // App pages such as /admin/users never start with /api, so they stay here.
      proxy: {
        '^/api/': env.VITE_API_URL || 'http://localhost:3000',
      },
    },
  }
})

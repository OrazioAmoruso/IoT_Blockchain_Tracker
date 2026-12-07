import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// In sviluppo Vite usa la 3001 (P03) e inoltra /api al proxy di lettura sulla
// 3000, che aggiunge i token lato server. Nessun segreto passa dal frontend.
export default defineConfig({
  plugins: [react()],
  envDir: false,
  server: {
    host: '127.0.0.1',
    port: 3001,
    strictPort: true,
    proxy: { '/api': { target: 'http://127.0.0.1:3000', changeOrigin: false } },
  },
});

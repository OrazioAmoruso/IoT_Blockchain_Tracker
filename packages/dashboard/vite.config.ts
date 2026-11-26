import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Porte secondo P03/P05: in sviluppo Vite usa 3001 e inoltra /api al proxy
// di sola lettura sulla 3000. Nessun token o segreto passa dal frontend:
// il proxy aggiunge il token reader lato server.
export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 3001,
    strictPort: true,
    proxy: {
      '/api': { target: 'http://127.0.0.1:3000', changeOrigin: false },
    },
  },
  preview: { host: '127.0.0.1', port: 3001, strictPort: true },
  build: { outDir: 'dist', sourcemap: false },
});

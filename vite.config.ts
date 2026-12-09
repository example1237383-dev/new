import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const PORT = process.env.PORT ?? '3000';

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
  server: {
    port: 5173,
    proxy: {
      '/api': { target: `http://localhost:${PORT}`, changeOrigin: true },
      '/ws': { target: `ws://localhost:${PORT}`, ws: true },
    },
  },
});

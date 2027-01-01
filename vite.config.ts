import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  root: 'client',
  // Relative asset URLs + <base href> written by the server: one build runs at / or in a folder (/staging/).
  base: './',
  plugins: [react(), tailwindcss()],
  build: { outDir: '../dist', emptyOutDir: true },
  server: {
    port: 5173,
    host: true,
    // Allow the DDEV router hostname (https://sgammer.ddev.site)
    allowedHosts: ['.ddev.site', 'localhost'],
    // Behind DDEV, the browser reaches Vite's HMR socket through the router on 443
    hmr: process.env.VITE_HMR_CLIENT_PORT ? { clientPort: Number(process.env.VITE_HMR_CLIENT_PORT) } : undefined,
    proxy: {
      '/api': 'http://localhost:4000',
      '/socket.io': { target: 'http://localhost:4000', ws: true },
    },
  },
});

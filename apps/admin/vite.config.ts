import { defineConfig } from 'vite';

// Dev: this page is served by Vite and everything else is proxied to the game server.
const server = 'http://127.0.0.1:' + (process.env.PORT ?? '3000');

export default defineConfig({
  base: '/admin/',
  server: {
    host: true, // reachable from phones on the same Wi-Fi
    port: 5174,
    strictPort: true,
    proxy: {
      '/ws': { target: server, ws: true },
      '/api': server,
      '/qr.png': server,
    },
  },
  build: { target: 'es2020' },
});

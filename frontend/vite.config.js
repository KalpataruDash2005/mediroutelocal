import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    port: 5173,
    proxy: {
      '/v1': 'http://localhost:4000',
      '/health': 'http://localhost:4000'
    }
  },
  build: {
    rollupOptions: {
      input: ['index.html', 'driver.html', 'paramedic.html', 'superadmin.html']
    }
  }
});

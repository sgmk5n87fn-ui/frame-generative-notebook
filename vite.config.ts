import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Keep every font subset as a file: the server's CSP allows fonts only from 'self', not data: URIs.
  build: { assetsInlineLimit: (filePath: string) => /\.woff2?$/.test(filePath) ? false : undefined },
  server: {
    host: '127.0.0.1', port: 5173, strictPort: true,
    proxy: { '/api': 'http://127.0.0.1:4317', '/media': 'http://127.0.0.1:4317' },
  },
});

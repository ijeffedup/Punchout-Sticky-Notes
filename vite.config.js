import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base: './' is required so the packaged app can load assets under Electron's file:// protocol.
export default defineConfig({
  base: './',
  plugins: [react()],
  server: {
    port: 5174,
    strictPort: true,
  },
});

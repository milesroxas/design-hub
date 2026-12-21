import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The app's own window. 3099 is this package's dev port; the hub a project serves is on the
// project's own port, in a frame.
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { port: 3099, strictPort: true },
  build: { target: 'safari16', outDir: 'dist', emptyOutDir: true },
});

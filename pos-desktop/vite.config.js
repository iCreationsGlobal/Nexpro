import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

/** React's hot reload adds an inline script while developing; the built app never needs one. */
const devCsp = {
  name: 'abs-pos-dev-csp',
  apply: 'serve',
  transformIndexHtml: (html) => html.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'"),
};

// The app loads dist/index.html from disk, so every asset path must be relative.
export default defineConfig({
  base: './',
  plugins: [react(), devCsp],
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 1500 },
});

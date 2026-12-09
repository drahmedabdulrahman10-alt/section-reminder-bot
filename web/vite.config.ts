import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const projectRoot = fileURLToPath(new URL('.', import.meta.url));
// The rotation + message engine lives in the bot so the dashboard preview and
// the WhatsApp message are produced by exactly the same code.
const engineDir = fileURLToPath(new URL('../bot/src', import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '@engine': engineDir },
  },
  server: {
    fs: { allow: [projectRoot, engineDir] },
  },
});

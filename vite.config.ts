import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  const disableHmr = process.env.DISABLE_HMR === 'true' || Boolean(process.env.DEFAULT_APP_PORT);
  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR and standalone WebSocket server are disabled in AI Studio to avoid port/watch conflicts.
      ws: disableHmr ? (false as const) : undefined,
      hmr: !disableHmr,
      watch: disableHmr ? null : {},
    },
  };
});

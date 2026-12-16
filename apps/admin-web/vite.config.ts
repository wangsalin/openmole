import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const { API_PROXY_TARGET } = loadEnv(mode, process.cwd(), 'API_PROXY_TARGET');
  const target = API_PROXY_TARGET?.trim() || 'http://127.0.0.1:3000';
  const proxy = {
    '/auth': target,
    '/admin': target,
    '/tenant': target,
    '/open': target,
    '/payment': target,
    '/health': target,
  };

  return {
    plugins: [react()],
    server: { proxy },
    preview: { proxy },
  };
});

import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { renderThemeBootstrapScript } from '@nevo/ui/design-system/theme-preference';
import { defineConfig, type Plugin } from 'vite';

import { THEME_STORAGE_KEY } from './src/app/theme';

/** Applies the stored theme before the first paint, so the page never flashes the other theme. */
function themeBootstrap(): Plugin {
  return {
    name: 'nevo-theme-bootstrap',
    transformIndexHtml: () => [
      {
        tag: 'script',
        children: renderThemeBootstrapScript({ storageKey: THEME_STORAGE_KEY }),
        injectTo: 'head-prepend',
      },
    ],
  };
}

export default defineConfig({
  plugins: [themeBootstrap(), react(), tailwindcss()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': 'http://127.0.0.1:4318',
    },
  },
});

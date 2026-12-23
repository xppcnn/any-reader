import { cloudflare } from '@cloudflare/vite-plugin';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss(), cloudflare()],
  environments: {
    client: {
      build: {
        rollupOptions: {
          output: {
            manualChunks(id) {
              if (!id.includes('node_modules')) return undefined;
              if (id.includes('/react/') || id.includes('/react-dom/') || id.includes('/scheduler/')) {
                return 'vendor-react';
              }
              if (id.includes('/katex/')) {
                return 'vendor-katex';
              }
              if (id.includes('/markdown-it') || id.includes('/dompurify/') || id.includes('/entities/')) {
                return 'vendor-markdown';
              }
              return undefined;
            },
          },
        },
      },
    },
  },
});

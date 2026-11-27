import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

export default defineConfig({
  root: 'src/renderer',
  base: './',
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@': path.resolve(import.meta.dirname, 'src/renderer') },
  },
  build: {
    outDir: '../../dist',
    emptyOutDir: true,
    rollupOptions: {
      onwarn(warning, defaultHandler) {
        // react-compiler-runtime ships a "use no memo" directive for the
        // compiler toolchain; this prebuilt file is never recompiled, so the
        // directive is not needed in the bundle. Silence just this warning.
        if (
          warning.code === 'MODULE_LEVEL_DIRECTIVE' &&
          warning.id?.includes('react-compiler-runtime')
        ) {
          return;
        }
        defaultHandler(warning);
      },
    },
  },
});

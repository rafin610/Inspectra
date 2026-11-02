import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    sourcemap: false,
    rollupOptions: {
      input: 'src/content/scanner.ts',
      output: {
        format: 'iife',
        inlineDynamicImports: true,
        entryFileNames: 'content/scanner.js',
      },
    },
  },
});

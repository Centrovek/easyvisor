import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { resolve } from 'node:path';
// @ts-ignore plain JS build script
import { designTokens } from './scripts/tokens.mjs';
// @ts-ignore plain JS build script
import { translations } from './scripts/translate.mjs';

// The content scripts: classic scripts (IIFE) with their CSS inlined, which the
// extension registers only for allowlisted sites. One per run, since an IIFE
// can't be split: content.js, and console.js with --mode console.
export default defineConfig(({ mode }) => ({
  // the console watcher shows no texts, so it does without the translations
  plugins: [designTokens(), ...(mode === 'console' ? [] : [translations({ bundled: true })]), svelte({ emitCss: false })],
  build: {
    outDir: resolve(import.meta.dirname, 'dist/ext'),
    emptyOutDir: false,
    target: 'es2022',
    lib: {
      entry: resolve(import.meta.dirname, mode === 'console' ? 'src/content/console.ts' : 'src/content/main.ts'),
      formats: ['iife'],
      name: 'Easyvisor',
      fileName: () => (mode === 'console' ? 'console.js' : 'content.js'),
    },
  },
}));

import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { resolve } from 'node:path';
// @ts-ignore plain JS build script
import { designTokens } from './scripts/tokens.mjs';
import { tileUsage } from './scripts/tile-usage.mjs';
// @ts-ignore plain JS build script
import { translations } from './scripts/translate.mjs';

// Two outputs from one codebase:
//   --mode web  dist/web: a plain page, served by the Go program on a node
//               (for now the proxy's -ui folder, at /easyvisor/ui/)
//   --mode ext  dist/ext: the browser extension's pages (the toolbar popup)
//               plus its manifest; the content script is built separately
//               (vite.content.config.ts) because it must be a single classic
//               script, not a module.
export default defineConfig(({ mode }) => {
  const ext = mode === 'ext';
  return {
    plugins: [designTokens(), tileUsage(), translations(), svelte()],
    base: './',
    root: resolve(import.meta.dirname, ext ? 'src/popup' : 'src/web'),
    publicDir: ext ? resolve(import.meta.dirname, 'public-ext') : false,
    build: {
      outDir: resolve(import.meta.dirname, ext ? 'dist/ext' : 'dist/web'),
      emptyOutDir: true,
      target: 'es2022',
      sourcemap: false,
    },
  };
});

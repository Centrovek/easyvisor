import { defineConfig } from 'vitest/config';
import { svelte } from '@sveltejs/vite-plugin-svelte';
// @ts-ignore plain JS build script
import { translations } from './scripts/translate.mjs';

// Unit tests for the shared code (the Connect rules, confirmations,
// formatting). The Svelte plugin compiles .svelte.ts files, which use runes.
// The pages' text goes through t() here too, as in a build, and stays English.
export default defineConfig({
  plugins: [translations(), svelte()],
  test: { root: import.meta.dirname, include: ['src/**/*.test.ts'], environment: 'node' },
});

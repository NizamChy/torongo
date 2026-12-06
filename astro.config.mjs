import { defineConfig } from 'astro/config';
import preact from '@astrojs/preact';

// GitHub Pages serves the site at /torongo/. Set BASE=/ when it moves to its own domain.
export default defineConfig({
  site: process.env.SITE ?? 'https://nizamchy.github.io',
  base: process.env.BASE ?? '/torongo',
  integrations: [preact()],
});

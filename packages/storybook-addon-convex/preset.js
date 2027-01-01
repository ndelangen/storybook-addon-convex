// Storybook preset: `addons: [{ name: 'storybook-addon-convex', options: { backend: '.storybook/convex.backend.ts' } }]`
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { mergeConfig } from 'vite';

import { convexStorybook } from './vite.js';

export const previewAnnotations = (entries = []) => [
  ...entries,
  fileURLToPath(new URL('./src/preview.tsx', import.meta.url)),
];

export const viteFinal = async (config, { configDir, backend, functionsDir, lowerPackages, lowerPaths, workerPlugins }) => {
  if (!backend) {
    throw new Error('storybook-addon-convex needs a `backend` option: the file that calls defineStorybookBackend.');
  }
  const root = resolve(configDir, '..');
  return mergeConfig(config, {
    plugins: convexStorybook({ backend, functionsDir, lowerPackages, lowerPaths, workerPlugins, root }),
  });
};

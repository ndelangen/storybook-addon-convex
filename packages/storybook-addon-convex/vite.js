// The Vite side of the addon: puts the user's Convex backend in a browser worker.
//
// It does three things:
// 1. Serves the user's backend file as `virtual:storybook-addon-convex/backend`, which the worker imports.
// 2. Replaces `node:async_hooks` with a Zone.js version, since convex-test needs AsyncLocalStorage.
// 3. Lowers every async function that can run in the worker, so Zone.js can follow it.
import { dirname, isAbsolute, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { transformWithOxc } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));
const BACKEND_ID = 'virtual:storybook-addon-convex/backend';
const SCRIPT = /\.[cm]?[jt]sx?$/;

/** Packages whose code runs inside the worker. The user can add their own with `lowerPackages`. */
const DEFAULT_WORKER_PACKAGES = ['convex', 'convex-test', 'convex-helpers', '@convex-dev/'];

function packagePathFragment(name) {
  return `${sep}node_modules${sep}${name.endsWith('/') ? name.replaceAll('/', sep) : `${name.replaceAll('/', sep)}${sep}`}`;
}

/**
 * @param {{
 *   backend: string,
 *   functionsDir?: string,
 *   lowerPackages?: string[],
 *   root?: string,
 * }} options
 * `backend`: the file that calls `defineStorybookBackend`, relative to `root`.
 * `functionsDir`: the Convex functions folder (default `convex` next to `root`).
 */
export function convexStorybook(options) {
  const root = options.root ?? process.cwd();
  const backend = isAbsolute(options.backend) ? options.backend : resolve(root, options.backend);
  const functionsDir = resolve(root, options.functionsDir ?? 'convex');
  const addonSource = resolve(here, 'src');
  const packages = [...DEFAULT_WORKER_PACKAGES, ...(options.lowerPackages ?? [])].map(packagePathFragment);

  const runsInWorker = (file) =>
    file === backend ||
    file.startsWith(functionsDir + sep) ||
    file.startsWith(addonSource + sep + 'worker') ||
    packages.some((fragment) => file.includes(fragment));

  /** @type {import('vite').Plugin} */
  const backendModule = {
    name: 'storybook-addon-convex:backend',
    enforce: 'pre',
    resolveId(id) {
      if (id === BACKEND_ID) {
        return backend;
      }
    },
  };

  /** @type {import('vite').Plugin} */
  const lowerAsync = {
    name: 'storybook-addon-convex:lower-async',
    enforce: 'pre',
    async transform(code, id) {
      const file = id.split('?', 1)[0];
      if (!SCRIPT.test(file) || !runsInWorker(file)) {
        return;
      }
      if (!/\basync\b|\bawait\b/.test(code)) {
        return;
      }
      const result = await transformWithOxc(code, file, {
        target: 'es2016',
        lang: file.endsWith('x') ? 'tsx' : file.match(/\.[cm]?ts$/) ? 'ts' : 'js',
      });
      return { code: result.code, map: result.map };
    },
  };

  /** @type {import('vite').Plugin} */
  const config = {
    name: 'storybook-addon-convex:config',
    config() {
      return {
        resolve: {
          alias: [{ find: /^node:async_hooks$/, replacement: resolve(here, 'async-hooks.js') }],
        },
        optimizeDeps: {
          // Prebundled dependencies skip the transform above and keep native `await`.
          exclude: ['convex', 'convex/browser', 'convex/react', 'convex/server', 'convex/values', 'convex-test', 'storybook-addon-convex'],
          // The CSF Factories entry imports Storybook's csf helpers from inside the excluded addon, so they are prebundled up front.
          include: ['zone.js', 'storybook/internal/csf'],
        },
        worker: {
          format: 'es',
          plugins: () => [backendModule, lowerAsync],
        },
      };
    },
  };

  return [config, backendModule, lowerAsync];
}

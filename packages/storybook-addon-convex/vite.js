// The Vite side of the addon: puts the user's Convex backend in a browser worker.
//
// It does four things:
// 1. Serves the user's backend file as `virtual:storybook-addon-convex/backend`, which the worker imports.
// 2. Replaces `node:async_hooks` with a Zone.js version, since convex-test needs AsyncLocalStorage.
// 3. Lowers every async function that can run in the worker, so Zone.js can follow it.
// 4. Loads the test files that components' test helpers glob as empty modules.
import { readFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { transformWithOxc } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));
const BACKEND_ID = 'virtual:storybook-addon-convex/backend';
const SCRIPT = /\.[cm]?[jt]sx?$/;
/** `process.env` other than `process.env.NODE_ENV`, which the build still fills in. */
const PROCESS_ENV = /(?<![\w$.])process\.env\b(?!\s*\.\s*NODE_ENV\b)/g;
/** An import of a test tool, which marks a package file as test-only. */
const TEST_TOOLS = /\bfrom\s+['"](vitest|@vitest\/[^'"]*|fast-check|@fast-check\/[^'"]*)['"]/;

/** Packages whose code runs inside the worker. The user can add their own with `lowerPackages`. */
const DEFAULT_WORKER_PACKAGES = ['convex', 'convex-test', 'convex-helpers', '@convex-dev/'];

/**
 * The app's own dependencies that run in the worker (Convex components such as `@convex-dev/auth`,
 * `convex-helpers`). They must not be prebundled: prebundling skips the async lowering, and the
 * components' test helpers ship as TypeScript with `import.meta.glob`, which only Vite's own
 * transform expands.
 */
function workerDependencies(root) {
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
  } catch {
    return [];
  }
  const names = Object.keys({ ...manifest.dependencies, ...manifest.devDependencies });
  return names.filter(
    (name) =>
      !['convex', 'convex-test'].includes(name) &&
      DEFAULT_WORKER_PACKAGES.some((p) => (p.endsWith('/') ? name.startsWith(p) : name === p))
  );
}

function packagePathFragment(name) {
  return `${sep}node_modules${sep}${name.endsWith('/') ? name.replaceAll('/', sep) : `${name.replaceAll('/', sep)}${sep}`}`;
}

/**
 * @param {{
 *   backend: string,
 *   functionsDir?: string,
 *   lowerPackages?: string[],
 *   lowerPaths?: string[],
 *   workerPlugins?: () => import('vite').PluginOption[],
 *   root?: string,
 * }} options
 * `backend`: the file that calls `defineStorybookBackend`, relative to `root`.
 * `functionsDir`: the Convex functions folder (default `convex` next to `root`).
 * `lowerPackages`: more packages your functions import, whose async functions must be lowered.
 * `lowerPaths`: more folders of your own that your functions import from, relative to `root`.
 * `workerPlugins`: more Vite plugins for the worker's build.
 */
export function convexStorybook(options) {
  const root = options.root ?? process.cwd();
  const backend = isAbsolute(options.backend) ? options.backend : resolve(root, options.backend);
  const functionsDir = resolve(root, options.functionsDir ?? 'convex');
  const lowerPaths = (options.lowerPaths ?? []).map((path) => resolve(root, path));
  const addonSource = resolve(here, 'src');
  const packageNames = [...DEFAULT_WORKER_PACKAGES, ...(options.lowerPackages ?? [])];
  const packages = packageNames.map(packagePathFragment);

  const runsInWorker = (file) =>
    file === backend ||
    file.startsWith(functionsDir + sep) ||
    lowerPaths.some((path) => file.startsWith(path + sep)) ||
    file.startsWith(addonSource + sep + 'worker') ||
    file.startsWith(addonSource + sep + 'convexStory.worker') ||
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

  /**
   * Components' test helpers glob their whole component folder, so the packages' own test files come
   * along, with their helpers (which import vitest or fast-check). They never run as Convex
   * functions: load them, and the test tools they import, empty.
   * @type {import('vite').Plugin}
   */
  const packageTests = {
    name: 'storybook-addon-convex:package-tests',
    enforce: 'pre',
    transform(code, id) {
      const file = id.split('?', 1)[0];
      if (!file.includes(`${sep}node_modules${sep}`) || !SCRIPT.test(file) || !runsInWorker(file)) {
        return;
      }
      if (/\.(test|spec)\.[cm]?[jt]sx?$/.test(file) || TEST_TOOLS.test(code)) {
        return { code: 'export {};', map: null };
      }
    },
  };

  /**
   * A production build replaces `process.env` with `{}`, which would hide the story's environment
   * from the functions. Worker code reads the worker's own env object instead.
   * @type {import('vite').Plugin}
   */
  const workerEnv = {
    name: 'storybook-addon-convex:worker-env',
    enforce: 'pre',
    transform(code, id) {
      const file = id.split('?', 1)[0];
      if (!SCRIPT.test(file) || !runsInWorker(file) || !PROCESS_ENV.test(code)) {
        return;
      }
      PROCESS_ENV.lastIndex = 0;
      return { code: code.replace(PROCESS_ENV, 'globalThis.__STORYBOOK_CONVEX_ENV__'), map: null };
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
          exclude: [
            'convex',
            'convex/browser',
            'convex/react',
            'convex/server',
            'convex/values',
            'convex-test',
            'storybook-addon-convex',
            // Aliased to the addon's own file; from an installed addon that file sits in node_modules,
            // where Vite would otherwise prebundle it as a dependency, halfway through a run.
            'node:async_hooks',
            ...workerDependencies(root),
          ],
          // The CSF Factories entry imports Storybook's csf helpers from inside the excluded addon, so they are prebundled up front.
          include: ['zone.js', 'storybook/internal/csf'],
        },
        worker: {
          format: 'es',
          plugins: () => [backendModule, packageTests, workerEnv, lowerAsync, ...(options.workerPlugins?.() ?? [])],
        },
      };
    },
  };

  return [config, backendModule, packageTests, lowerAsync];
}

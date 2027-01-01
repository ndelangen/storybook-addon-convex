// Runs before anything else in the worker, so every later module sees these globals.
import 'zone.js';

const NativeDate = Date;
let storyNow = Date.parse('2026-01-01T12:00:00.000Z');

/** Every story starts at the same instant, so seeded `_creationTime`s and "2 minutes ago" texts are stable. */
export function setStoryNow(now: number) {
  storyNow = now;
}

class StoryDate extends NativeDate {
  constructor(...args: unknown[]) {
    if (args.length === 0) {
      super(storyNow);
    } else {
      // @ts-expect-error Date takes the same arguments as the native one.
      super(...args);
    }
  }

  static override now() {
    return storyNow;
  }
}
Object.defineProperty(globalThis, 'Date', { value: StoryDate, configurable: true, writable: true });

/** Functions that call out to the network get a clear error instead of a real request. */
Object.defineProperty(globalThis, 'fetch', {
  configurable: true,
  writable: true,
  value: () => Promise.reject(new Error('Storybook Convex workers cannot reach the network. Stub this call in the story.')),
});

/** Functions can't start workers of their own, as they can't on a deployment. */
Object.defineProperty(globalThis, 'Worker', {
  configurable: true,
  writable: true,
  value: class StoryWorkerCannotStartWorkers {
    constructor() {
      throw new Error('Storybook Convex workers cannot start other workers.');
    }
  },
});

// The deployment URLs a real backend always sets. Convex Auth checks token issuers against the
// cloud URL, and convex-test signs `ctx.auth.signJwt` tokens with it. A story's `env` can override them.
const DEPLOYMENT_ENV: Record<string, string> = {
  CONVEX_CLOUD_URL: 'http://127.0.0.1:3210',
  CONVEX_SITE_URL: 'http://127.0.0.1:3211',
};
const env: Record<string, string> = { ...DEPLOYMENT_ENV };
// Vite's production build replaces `process.env` with `{}`, so the addon's Vite plugin points worker
// code at this name instead.
Object.assign(globalThis, { global: globalThis, process: { env }, __STORYBOOK_CONVEX_ENV__: env });

export function setEnv(values: Record<string, string>) {
  for (const key of Object.keys(env)) {
    delete env[key];
  }
  Object.assign(env, DEPLOYMENT_ENV, values);
}

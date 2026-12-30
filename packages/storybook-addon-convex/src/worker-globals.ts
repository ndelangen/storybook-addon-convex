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

const env: Record<string, string> = {};
Object.assign(globalThis, { global: globalThis, process: { env } });

export function setEnv(values: Record<string, string>) {
  for (const key of Object.keys(env)) {
    delete env[key];
  }
  Object.assign(env, values);
}

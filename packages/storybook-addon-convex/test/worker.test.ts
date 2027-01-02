import { expect, test } from 'vitest';
// @ts-expect-error The Vite plugin ships as JavaScript.
import { convexStorybook } from '../vite.js';
import { resetMutationHistory } from '../src/mutationHistory';

test('reset forgets disconnected sessions and keeps open clients ready for new requests', () => {
  const history = new Map(['old', 'live'].map(id => [id, new Map([[1, { success: true }]])] as const));
  resetMutationHistory(history, [{ sessionId: 'live' }, { sessionId: null }]);
  expect([...history.keys()]).toEqual(['live']);
  expect(history.get('live')?.size).toBe(0);
});

test('worker builds rewrite environment reads and preserve literal text and NODE_ENV', async () => {
  const [config] = convexStorybook({ root: '/project', backend: 'backend.ts' });
  const plugins = config.config().worker.plugins();
  const env = plugins.find((plugin: { name: string }) => plugin.name === 'storybook-addon-convex:worker-env');
  const source = `export const values = [process.env.APP_NAME, "Missing process.env.APP_NAME", process.env.NODE_ENV];`;
  const { code } = await env.transform(source, '/project/convex/info.ts');
  expect(code).toContain('globalThis.__STORYBOOK_CONVEX_ENV__.APP_NAME');
  expect(code).toContain('Missing process.env.APP_NAME');
  expect(code).toContain('process.env.NODE_ENV');
});

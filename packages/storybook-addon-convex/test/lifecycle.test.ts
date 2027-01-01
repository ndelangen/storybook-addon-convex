// The story backend's lifecycle, against a worker the test answers by hand: when a story may
// start, what cancelling does, and what a story's end leaves behind.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { StoryBackend, clearWorkerPool } from '../src/client';
import type { PageToWorker, WorkerToPage } from '../src/messages';
import { refText } from '../src/seed';

const workers: FakeWorker[] = [];

class FakeWorker extends EventTarget {
  sent: PageToWorker[] = [];
  terminated = false;

  constructor() {
    super();
    workers.push(this);
  }

  postMessage(message: PageToWorker) {
    this.sent.push(message);
  }

  terminate() {
    this.terminated = true;
  }

  /** Answers the latest request of this kind. */
  reply(kind: PageToWorker['kind'], result: unknown) {
    const request = [...this.sent].reverse().find((message) => message.kind === kind) as { id: number } | undefined;
    if (!request) {
      throw new Error(`No ${kind} request was sent.`);
    }
    const data: WorkerToPage = { kind: 'reply', id: request.id, ok: true, result: result as never };
    this.dispatchEvent(new MessageEvent('message', { data }));
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  workers.length = 0;
  vi.stubGlobal('Worker', FakeWorker);
});

afterEach(() => {
  clearWorkerPool();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test('a story starts only once its database is seeded, and its args get the seeded ids', async () => {
  let started = false;
  const pending = StoryBackend.start({ database: { documents: [] } }).then((backend) => {
    started = true;
    return backend;
  });
  await Promise.resolve();
  expect(started).toBe(false);
  workers[0]!.reply('reset', { game: 'games|1' });
  const backend = await pending;
  expect(backend.resolveArgs({ path: refText('game', '/play/__seed_ref__') })).toEqual({ path: '/play/games|1' });
  backend.dispose();
});

test('cancelling a story that is still seeding rejects it and stops its busy worker', async () => {
  const controller = new AbortController();
  const pending = StoryBackend.start({ database: { documents: [] } }, controller.signal);
  const rejected = expect(pending).rejects.toThrow('The story ended');
  controller.abort();
  await rejected;
  // The worker is still busy seeding, so it never answers the pool's ping and is stopped.
  await vi.advanceTimersByTimeAsync(2500);
  expect(workers[0]!.terminated).toBe(true);
});

test('an ended story refuses calls, and its idle worker serves the next story', async () => {
  const first = StoryBackend.start({ database: { documents: [] } });
  workers[0]!.reply('reset', {});
  const backend = await first;
  backend.dispose();
  await expect(backend.tables()).rejects.toThrow('The story ended');
  workers[0]!.reply('ping', null);
  const second = StoryBackend.start({ database: { documents: [] } });
  expect(workers).toHaveLength(1);
  workers[0]!.reply('reset', {});
  (await second).dispose();
  expect(workers[0]!.terminated).toBe(false);
});

test('a worker that failed while idle is stopped, not handed to the next story', async () => {
  const first = StoryBackend.start({ database: { documents: [] } });
  workers[0]!.reply('reset', {});
  (await first).dispose();
  workers[0]!.reply('ping', null);
  workers[0]!.dispatchEvent(Object.assign(new Event('error'), { message: 'boom' }));
  const second = StoryBackend.start({ database: { documents: [] } });
  expect(workers[0]!.terminated).toBe(true);
  expect(workers).toHaveLength(2);
  workers[1]!.reply('reset', {});
  (await second).dispose();
});

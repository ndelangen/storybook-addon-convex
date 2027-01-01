// The page side: a worker per story, and a real ConvexReactClient whose WebSocket leads to it.
import { ConvexReactClient } from 'convex/react';
import { getFunctionName } from 'convex/server';
import type { FunctionArgs, FunctionReference, FunctionReturnType } from 'convex/server';
import { ConvexError, convexToJson, jsonToConvex } from 'convex/values';
import type { JSONValue, Value } from 'convex/values';

import { isConvexAuthSubject } from './messages';
import type { CallKind, PageToWorker, StoryIdentity, WorkerToPage } from './messages';
import { isSeedRef } from './seed';
import type { ConvexStoryDatabase } from './seed';

type Request = PageToWorker extends infer Message
  ? Message extends { id: number }
    ? Omit<Message, 'id'>
    : never
  : never;

/** The story clock's default start. */
export const DEFAULT_STORY_NOW = Date.parse('2026-01-01T12:00:00.000Z');

function base64Url(text: string) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  bytes.forEach((byte) => (binary += String.fromCharCode(byte)));
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

function encodeSubject(subject: StoryIdentity['subject']): string {
  if (isConvexAuthSubject(subject)) {
    return `$convexAuthUser:${encodeSubject(subject.$convexAuthUser)}`;
  }
  return isSeedRef(subject) ? `$seedRef:${subject.$seedRef}` : subject;
}

/** An unsigned JWT for the story's identity. The worker reads it; nothing else ever checks it. */
export function storyToken(identity: StoryIdentity): string {
  const { subject, issuer, ...claims } = identity;
  const nowSeconds = Math.floor(Date.now() / 1000);
  const payload = {
    ...claims,
    sub: encodeSubject(subject),
    iss: issuer ?? 'https://storybook.invalid',
    iat: nowSeconds,
    exp: nowSeconds + 60 * 60 * 24,
  };
  return `${base64Url(JSON.stringify({ alg: 'none', typ: 'JWT' }))}.${base64Url(JSON.stringify(payload))}.`;
}

let nextConnection = 1;

/**
 * Story workers are kept between stories: starting one loads convex-test and every function module,
 * which costs far more than reseeding. A story takes an idle worker, resets its database, and gives
 * it back when it ends. A worker that failed is never reused.
 */
type PooledWorker = { worker: Worker; owner: StoryBackend | null; broken: boolean };
const idleWorkers: PooledWorker[] = [];
/** Enough for a story and the next one to overlap while Storybook switches between them. */
const MAX_IDLE_WORKERS = 2;

function takeWorker(): PooledWorker {
  const reused = idleWorkers.pop();
  if (reused) {
    return reused;
  }
  const pooled: PooledWorker = {
    worker: new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'convex-story' }),
    owner: null,
    broken: false,
  };
  pooled.worker.addEventListener('message', (event: MessageEvent<WorkerToPage>) => pooled.owner?.receive(event.data));
  pooled.worker.addEventListener('error', (event) => {
    pooled.broken = true;
    pooled.owner?.fail(new Error(`The story's Convex worker failed: ${event.message}`));
  });
  return pooled;
}

function giveBackWorker(pooled: PooledWorker) {
  pooled.owner = null;
  if (pooled.broken || idleWorkers.length >= MAX_IDLE_WORKERS) {
    pooled.worker.terminate();
    return;
  }
  idleWorkers.push(pooled);
}

/** Stops every idle worker, for tests of the addon itself. */
export function clearWorkerPool() {
  for (const pooled of idleWorkers.splice(0)) {
    pooled.worker.terminate();
  }
}

export type StoryBackendOptions = {
  database?: ConvexStoryDatabase;
  identity?: StoryIdentity | null;
  /** When the story happens: `Date.now()` inside every function. */
  now?: string | number;
};

/**
 * One story's backend. Play functions get it as `context.loaded.convex`.
 * Calls made through it run as the story's viewer unless told otherwise.
 */
export class StoryBackend {
  readonly client: ConvexReactClient;
  /** Seed `$key`s mapped to the ids the rows got. */
  ids: Record<string, string> = {};
  private readonly pooled: PooledWorker;
  private readonly pending = new Map<number, { resolve: (value: JSONValue) => void; reject: (error: Error) => void }>();
  private readonly sockets = new Map<number, { deliver: (data: string) => void }>();
  private nextId = 1;
  private disposed = false;

  private constructor(private readonly identity: StoryIdentity | null) {
    this.pooled = takeWorker();
    this.pooled.owner = this;
    this.client = new ConvexReactClient('https://storybook-addon-convex.convex.cloud', {
      webSocketConstructor: this.socketClass(),
      skipConvexDeploymentUrlCheck: true,
      unsavedChangesWarning: false,
    });
    const token = identity ? storyToken(identity) : null;
    const auth = { isLoading: false, isAuthenticated: token !== null, fetchAccessToken: async () => token };
    this.useAuth = () => auth;
  }

  /**
   * The story's sign-in state, for `ConvexProviderWithAuth`: the viewer is signed in from the start,
   * so `useConvexAuth()`, `<Authenticated>` and `<Unauthenticated>` behave as in the app.
   */
  readonly useAuth: () => { isLoading: boolean; isAuthenticated: boolean; fetchAccessToken: () => Promise<string | null> };

  static async start(options: StoryBackendOptions, signal?: AbortSignal): Promise<StoryBackend> {
    const backend = new StoryBackend(options.identity ?? null);
    signal?.addEventListener('abort', () => backend.dispose(), { once: true });
    const now = options.now === undefined ? DEFAULT_STORY_NOW : typeof options.now === 'number' ? options.now : Date.parse(options.now);
    const ids = await backend.request({ kind: 'reset', documents: options.database?.documents ?? [], now });
    backend.ids = ids as Record<string, string>;
    return backend;
  }

  /** The id the seed row with this `$key` got. */
  id<Table extends string = string>(key: string) {
    const id = this.ids[key];
    if (!id) {
      throw new Error(`No seed row has $key "${key}".`);
    }
    return id as import('convex/values').GenericId<Table>;
  }

  /** Replaces `ref()`s in story args with the ids the rows got. */
  resolveArgs<Args>(args: Args): Args {
    const walk = (value: unknown): unknown => {
      if (isSeedRef(value)) {
        return this.id(value.$seedRef);
      }
      if (Array.isArray(value)) {
        return value.map(walk);
      }
      if (typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype) {
        return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, walk(item)]));
      }
      return value;
    };
    return walk(args) as Args;
  }

  query<Query extends FunctionReference<'query'>>(query: Query, args: FunctionArgs<Query>, options?: CallOptions) {
    return this.call<FunctionReturnType<Query>>('query', query, args, options);
  }

  mutation<Mutation extends FunctionReference<'mutation'>>(mutation: Mutation, args: FunctionArgs<Mutation>, options?: CallOptions) {
    return this.call<FunctionReturnType<Mutation>>('mutation', mutation, args, options);
  }

  action<Action extends FunctionReference<'action'>>(action: Action, args: FunctionArgs<Action>, options?: CallOptions) {
    return this.call<FunctionReturnType<Action>>('action', action, args, options);
  }

  /** Runs every scheduled function, including ones they schedule, then updates the page. */
  async finishScheduledFunctions() {
    await this.request({ kind: 'settle' });
  }

  /** Every table's rows, for debugging a story. */
  async tables() {
    return jsonToConvex(await this.request({ kind: 'tables' })) as Record<string, Array<Record<string, Value>>>;
  }

  dispose() {
    if (this.disposed) {
      return;
    }
    // Hang up first, so the worker forgets this story's subscriptions before the next story gets it.
    for (const connection of this.sockets.keys()) {
      this.post({ kind: 'socket-close', connection });
    }
    this.sockets.clear();
    this.disposed = true;
    giveBackWorker(this.pooled);
    this.fail(new Error('The story ended, so its Convex backend is gone.'));
    // React may still unmount the story's provider, which talks to the client, so close it afterwards.
    setTimeout(() => void this.client.close(), 0);
  }

  /** @internal Rejects every call still waiting for the worker. */
  fail(error: Error) {
    for (const { reject } of this.pending.values()) {
      reject(error);
    }
    this.pending.clear();
  }

  private post(message: PageToWorker) {
    this.pooled.worker.postMessage(message);
  }

  private async call<Result>(
    call: CallKind,
    reference: FunctionReference<CallKind>,
    args: unknown,
    options: CallOptions = {}
  ): Promise<Result> {
    const result = await this.request({
      kind: 'call',
      call,
      name: getFunctionName(reference),
      args: convexToJson((args ?? {}) as Value),
      identity: options.identity === undefined ? this.identity : options.identity,
    });
    return jsonToConvex(result) as Result;
  }

  private request(message: Request): Promise<JSONValue> {
    if (this.disposed) {
      return Promise.reject(new Error('The story ended, so its Convex backend is gone.'));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.post({ ...message, id } as PageToWorker);
    });
  }

  /** @internal A message from the worker, while this story owns it. */
  receive(message: WorkerToPage) {
    if (message.kind === 'socket-message') {
      this.sockets.get(message.connection)?.deliver(message.data);
      return;
    }
    const pending = this.pending.get(message.id);
    if (!pending) {
      return;
    }
    this.pending.delete(message.id);
    if (message.ok) {
      pending.resolve(message.result);
    } else {
      pending.reject(message.errorData === undefined ? new Error(message.error) : new ConvexError(jsonToConvex(message.errorData) as any));
    }
  }

  /** A WebSocket class for this story: what the client sends goes to the worker, and back. */
  private socketClass(): typeof WebSocket {
    const backend = this;
    class StoryWebSocket {
      static readonly CONNECTING = 0;
      static readonly OPEN = 1;
      static readonly CLOSING = 2;
      static readonly CLOSED = 3;
      readonly connection = nextConnection++;
      readyState = StoryWebSocket.CONNECTING;
      onopen: ((event: Event) => void) | null = null;
      onmessage: ((event: MessageEvent) => void) | null = null;
      onclose: ((event: CloseEvent) => void) | null = null;
      onerror: ((event: Event) => void) | null = null;

      constructor(readonly url: string) {
        backend.sockets.set(this.connection, {
          deliver: (data) => {
            if (this.readyState === StoryWebSocket.OPEN) {
              this.onmessage?.(new MessageEvent('message', { data }));
            }
          },
        });
        backend.post({ kind: 'socket-open', connection: this.connection } satisfies PageToWorker);
        queueMicrotask(() => {
          if (this.readyState === StoryWebSocket.CONNECTING) {
            this.readyState = StoryWebSocket.OPEN;
            this.onopen?.(new Event('open'));
          }
        });
      }

      send(data: string) {
        if (!backend.disposed) {
          backend.post({ kind: 'socket-send', connection: this.connection, data } satisfies PageToWorker);
        }
      }

      close(code = 1000, reason = '') {
        if (this.readyState === StoryWebSocket.CLOSED) {
          return;
        }
        this.readyState = StoryWebSocket.CLOSED;
        backend.sockets.delete(this.connection);
        if (!backend.disposed) {
          backend.post({ kind: 'socket-close', connection: this.connection } satisfies PageToWorker);
        }
        queueMicrotask(() => this.onclose?.(new CloseEvent('close', { code, reason })));
      }
    }
    return StoryWebSocket as unknown as typeof WebSocket;
  }
}

export type CallOptions = {
  /** Run as someone else, or as nobody with `null`. Defaults to the story's identity. */
  identity?: StoryIdentity | null;
};

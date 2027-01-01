// The page side: a pooled worker per story, and a real ConvexReactClient whose WebSocket leads to it.
import { ConvexReactClient } from 'convex/react';
import { getFunctionName } from 'convex/server';
import type { FunctionArgs, FunctionReference, FunctionReturnType } from 'convex/server';
import { ConvexError, convexToJson, jsonToConvex } from 'convex/values';
import type { GenericId, JSONValue, Value } from 'convex/values';

import type { CallKind, FetchResponse, PageToWorker, StoryIdentity, WorkerToPage } from './messages';
import { STORY_ISSUER } from './messages';
import { isSeedRef, resolveRefs } from './seed';
import type { ConvexStoryDatabase } from './seed';

type Request = PageToWorker extends infer Message
  ? Message extends { id: number }
    ? Omit<Message, 'id'>
    : never
  : never;

/** The story clock's default start. */
export const DEFAULT_STORY_NOW = Date.parse('2026-01-01T12:00:00.000Z');

/** The address every story client is given. It never resolves: the client's WebSocket leads to the worker. */
const STORY_DEPLOYMENT_URL = 'https://storybook.invalid';

function base64Url(text: string) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  bytes.forEach((byte) => (binary += String.fromCharCode(byte)));
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

/** An unsigned JWT for the story's identity. The worker reads it; nothing else ever checks it. */
export function storyToken(identity: StoryIdentity): string {
  const { subject, issuer, ...claims } = identity;
  const nowSeconds = Math.floor(Date.now() / 1000);
  const payload = {
    ...claims,
    // A subject made of seed references travels as it is; the worker resolves it.
    ...(typeof subject === 'string' ? { sub: subject } : { sub: 'storybook', storybook_subject: subject }),
    iss: issuer ?? STORY_ISSUER,
    iat: nowSeconds,
    exp: nowSeconds + 60 * 60 * 24,
  };
  return `${base64Url(JSON.stringify({ alg: 'none', typ: 'JWT' }))}.${base64Url(JSON.stringify(payload))}.`;
}

let nextConnection = 1;

/**
 * Story workers are kept between stories: starting one loads convex-test and every function module,
 * which costs far more than reseeding. A story takes an idle worker, resets its database, and gives
 * it back when it ends. A worker that failed, or is still busy a while after its story ended (say, on
 * an action that never returns), is stopped instead of reused.
 */
type PooledWorker = { worker: Worker; owner: StoryBackend | null; broken: boolean };
const idleWorkers: PooledWorker[] = [];
/** Enough for a story and the next one to overlap while Storybook switches between them. */
const MAX_IDLE_WORKERS = 2;
const RETIRE_WAIT_MS = 2000;

function takeWorker(): PooledWorker {
  let reused: PooledWorker | undefined;
  while ((reused = idleWorkers.pop())) {
    if (!reused.broken) {
      return reused;
    }
    reused.worker.terminate();
  }
  const pooled: PooledWorker = {
    worker: new Worker(new URL('./convexStory.worker.ts', import.meta.url), { type: 'module', name: 'convex-story' }),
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

/** Pools the worker once it has answered a ping, which it does only after every earlier message. */
function giveBackWorker(pooled: PooledWorker) {
  pooled.owner = null;
  if (pooled.broken) {
    pooled.worker.terminate();
    return;
  }
  const id = -1;
  let settled = false;
  const finish = (idle: boolean) => {
    if (settled) {
      return;
    }
    settled = true;
    pooled.worker.removeEventListener('message', listener);
    clearTimeout(timer);
    if (idle && !pooled.broken && pooled.owner === null && idleWorkers.length < MAX_IDLE_WORKERS) {
      idleWorkers.push(pooled);
    } else if (pooled.owner === null) {
      pooled.worker.terminate();
    }
  };
  const listener = (event: MessageEvent<WorkerToPage>) => {
    if (event.data.kind === 'reply' && event.data.id === id) {
      finish(true);
    }
  };
  const timer = setTimeout(() => finish(false), RETIRE_WAIT_MS);
  pooled.worker.addEventListener('message', listener);
  pooled.worker.postMessage({ kind: 'ping', id } satisfies PageToWorker);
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
  /** When the rows are written: `Date.now()` inside every function. */
  now?: string | number;
  /**
   * How long after the seeding the story opens, in milliseconds: rows keep the creation time `now`,
   * and every later call runs this much later. For data that has aged, such as an expired session.
   */
  elapsed?: number;
  /** `process.env` additions for this story, on top of the backend's `env`. */
  env?: Record<string, string>;
  /** One of the backend's `queryModes`, which decides how the page hears its queries. */
  queryMode?: string;
};

function storyTime(now: StoryBackendOptions['now']) {
  return now === undefined ? DEFAULT_STORY_NOW : typeof now === 'number' ? now : Date.parse(now);
}

type Auth = { isLoading: boolean; isAuthenticated: boolean; fetchAccessToken: () => Promise<string | null> };

/**
 * One story's backend. Play functions get it with `storyConvex(context)`, components with
 * `useStoryConvex()`. Calls made through it run as the story's viewer unless told otherwise.
 */
export class StoryBackend {
  readonly client: ConvexReactClient;
  /** Seed `$key`s mapped to the ids the rows got. */
  ids: Record<string, string> = {};
  /**
   * The story's sign-in state, for `ConvexProviderWithAuth`: the viewer is signed in from the start,
   * so `useConvexAuth()`, `<Authenticated>` and `<Unauthenticated>` behave as in the app.
   */
  readonly useAuth: () => Auth;
  private readonly pooled: PooledWorker;
  private readonly pending = new Map<number, { resolve: (value: JSONValue) => void; reject: (error: Error) => void }>();
  private readonly sockets = new Map<number, { deliver: (data: string) => void; fail: () => void }>();
  private nextId = 1;
  private disposed = false;

  private constructor(private readonly options: StoryBackendOptions) {
    this.pooled = takeWorker();
    this.pooled.owner = this;
    this.client = new ConvexReactClient(STORY_DEPLOYMENT_URL, {
      webSocketConstructor: this.socketClass(),
      skipConvexDeploymentUrlCheck: true,
      unsavedChangesWarning: false,
    });
    const token = options.identity ? storyToken(options.identity) : null;
    const auth: Auth = { isLoading: false, isAuthenticated: token !== null, fetchAccessToken: async () => token };
    this.useAuth = () => auth;
  }

  static async start(options: StoryBackendOptions, signal?: AbortSignal): Promise<StoryBackend> {
    const backend = new StoryBackend(options);
    const abandon = () => backend.dispose();
    signal?.addEventListener('abort', abandon, { once: true });
    try {
      await backend.reset();
      signal?.throwIfAborted();
      return backend;
    } catch (error) {
      backend.dispose();
      throw error;
    } finally {
      signal?.removeEventListener('abort', abandon);
    }
  }

  /** The story's viewer. */
  get identity(): StoryIdentity | null {
    return this.options.identity ?? null;
  }

  /**
   * Replaces the database with the story's rows again, or with `database`. The page stays open and
   * every query it shows answers afresh.
   */
  async reset(database: ConvexStoryDatabase | undefined = this.options.database) {
    const ids = await this.request({
      kind: 'reset',
      documents: database?.documents ?? [],
      now: storyTime(this.options.now),
      elapsed: this.options.elapsed ?? 0,
      env: this.options.env ?? {},
    });
    this.ids = ids as Record<string, string>;
  }

  /** The id the seed row with this `$key` got. */
  id<Table extends string = string>(key: string): GenericId<Table> {
    const id = this.ids[key];
    if (!id) {
      throw new Error(`No seed row has $key "${key}".`);
    }
    return id as GenericId<Table>;
  }

  /** Replaces `ref()`s and `refText()`s in story args with the ids, or text, they stand for. */
  resolveArgs<Args>(args: Args): Args {
    const ids = new Map(Object.entries(this.ids));
    const walk = (value: unknown): unknown => {
      if (isSeedRef(value)) {
        return resolveRefs(value, ids);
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

  /** Calls one of the app's HTTP actions (`convex/http.ts`), as `fetch` would at the deployment's site URL. */
  async fetch(path: string, init: RequestInit = {}): Promise<Response> {
    const request = new Request(new URL(path, 'https://storybook.invalid'), init);
    const body = init.body === undefined || init.body === null ? null : await request.text();
    const result = (await this.request({
      kind: 'fetch',
      path: `${new URL(request.url).pathname}${new URL(request.url).search}`,
      method: request.method,
      headers: [...request.headers.entries()],
      body,
    })) as FetchResponse;
    return new Response(result.body, { status: result.status, statusText: result.statusText, headers: result.headers });
  }

  /** Runs every scheduled function, including ones they schedule, then updates the page. */
  async finishScheduledFunctions() {
    await this.request({ kind: 'settle' });
  }

  /** Every table's rows, for debugging a story. */
  async tables() {
    return jsonToConvex(await this.request({ kind: 'tables' })) as Record<string, Array<Record<string, Value>>>;
  }

  /** Ends the story: its calls fail from now on, and its worker goes back to the pool. */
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

  /** @internal Rejects every call still waiting for the worker, and drops the page's connections. */
  fail(error: Error) {
    for (const { reject } of this.pending.values()) {
      reject(error);
    }
    this.pending.clear();
    if (this.pooled.broken) {
      for (const socket of this.sockets.values()) {
        socket.fail();
      }
    }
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
    if (this.pooled.broken) {
      return Promise.reject(new Error("The story's Convex worker failed."));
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
    return storySocketClass({
      open: (connection, deliver, fail) => {
        if (backend.disposed) {
          fail();
          return;
        }
        backend.sockets.set(connection, { deliver, fail });
        backend.post({ kind: 'socket-open', connection, queryMode: backend.options.queryMode });
      },
      send: (connection, data) => {
        if (!backend.disposed) {
          backend.post({ kind: 'socket-send', connection, data });
        }
      },
      close: (connection) => {
        if (backend.sockets.delete(connection) && !backend.disposed) {
          backend.post({ kind: 'socket-close', connection });
        }
      },
    });
  }
}

export type CallOptions = {
  /** Run as someone else, or as nobody with `null`. Defaults to the story's identity. */
  identity?: StoryIdentity | null;
};

type SocketHooks = {
  open: (connection: number, deliver: (data: string) => void, fail: () => void) => void;
  send: (connection: number, data: string) => void;
  close: (connection: number) => void;
};

/** A stand-in for the browser's WebSocket that hands each frame to `hooks` instead of the network. */
function storySocketClass(hooks: SocketHooks): typeof WebSocket {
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
      hooks.open(
        this.connection,
        (data) => {
          if (this.readyState === StoryWebSocket.OPEN) {
            this.onmessage?.(new MessageEvent('message', { data }));
          }
        },
        () => {
          // The worker crashed: the client hears its connection drop instead of waiting for answers.
          if (this.readyState !== StoryWebSocket.CLOSED) {
            this.readyState = StoryWebSocket.CLOSED;
            this.onerror?.(new Event('error'));
            this.onclose?.(new CloseEvent('close', { code: 1011, reason: 'The story worker failed.' }));
          }
        }
      );
      queueMicrotask(() => {
        if (this.readyState === StoryWebSocket.CONNECTING) {
          this.readyState = StoryWebSocket.OPEN;
          this.onopen?.(new Event('open'));
        }
      });
    }

    send(data: string) {
      if (this.readyState === StoryWebSocket.OPEN) {
        hooks.send(this.connection, data);
      }
    }

    close(code = 1000, reason = '') {
      if (this.readyState === StoryWebSocket.CLOSED) {
        return;
      }
      this.readyState = StoryWebSocket.CLOSED;
      hooks.close(this.connection);
      queueMicrotask(() => this.onclose?.(new CloseEvent('close', { code, reason })));
    }
  }
  return StoryWebSocket as unknown as typeof WebSocket;
}

/**
 * A client for a story with no database: its sign-in is accepted, no query is ever answered (so the
 * page shows its loading state), and every mutation and action is refused.
 */
export function inertClient(): ConvexReactClient {
  type Server = { deliver: (data: string) => void; querySet: number; identity: number; ping: ReturnType<typeof setInterval> };
  const servers = new Map<number, Server>();
  // The inert server's timestamp never moves.
  const zeroTs = btoa(String.fromCharCode(0, 0, 0, 0, 0, 0, 0, 0));
  const reply = (connection: number, message: Record<string, unknown>) => {
    const server = servers.get(connection);
    if (server) {
      queueMicrotask(() => server.deliver(JSON.stringify(message)));
    }
  };
  const transition = (connection: number, next: { querySet?: number; identity?: number }) => {
    const server = servers.get(connection);
    if (!server) {
      return;
    }
    const startVersion = { querySet: server.querySet, identity: server.identity, ts: zeroTs };
    Object.assign(server, next);
    const endVersion = { querySet: server.querySet, identity: server.identity, ts: zeroTs };
    reply(connection, { type: 'Transition', startVersion, endVersion, modifications: [] });
  };
  return new ConvexReactClient(STORY_DEPLOYMENT_URL, {
    webSocketConstructor: storySocketClass({
      // Pings keep an idle client from deciding the server has gone, which it does after a minute of silence.
      open: (connection, deliver) =>
        servers.set(connection, {
          deliver,
          querySet: 0,
          identity: 0,
          ping: setInterval(() => reply(connection, { type: 'Ping' }), 20_000),
        }),
      close: (connection) => {
        clearInterval(servers.get(connection)?.ping);
        servers.delete(connection);
      },
      send: (connection, data) => {
        const message = JSON.parse(data) as { type: string; newVersion?: number; baseVersion?: number; requestId?: number };
        if (message.type === 'ModifyQuerySet') {
          transition(connection, { querySet: message.newVersion });
        } else if (message.type === 'Authenticate') {
          transition(connection, { identity: (message.baseVersion ?? 0) + 1 });
        } else if (message.type === 'Mutation' || message.type === 'Action') {
          reply(connection, {
            type: `${message.type}Response`,
            requestId: message.requestId,
            success: false,
            result: `This story has no Convex database, so it cannot run a ${message.type.toLowerCase()}.`,
            logLines: [],
          });
        }
      },
    }),
    skipConvexDeploymentUrlCheck: true,
    unsavedChangesWarning: false,
  });
}

const inertAuth: Auth = { isLoading: false, isAuthenticated: true, fetchAccessToken: async () => 'storybook' };
/** The inert client's sign-in state: signed in, so pages that wait for a viewer render. */
export const useInertAuth = () => inertAuth;

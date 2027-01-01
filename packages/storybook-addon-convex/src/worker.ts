/// <reference lib="webworker" />
// The story's Convex backend: convex-test running the app's real functions, behind a small
// server that speaks Convex's WebSocket sync protocol to the page's real ConvexReactClient.
import { setEnv, setStoryNow } from './worker-globals';

import { convexTest } from 'convex-test';
import { componentsGeneric, makeFunctionReference } from 'convex/server';
import type { GenericMutationCtx } from 'convex/server';
import { Base64, convexToJson, jsonToConvex } from 'convex/values';
import type { JSONValue, Value } from 'convex/values';
// @ts-expect-error Served by the addon's Vite plugin: the user's `defineStorybookBackend` file.
import backendModule from 'virtual:storybook-addon-convex/backend';

import type { StorybookBackend } from './backend';
import { isConvexAuthSubject } from './messages';
import type { CallKind, PageToWorker, StoryIdentity, WorkerToPage } from './messages';
import { insertionOrder, isSeedRef, resolveRefs } from './seed';
import type { SeedDocument } from './seed';

const backend = backendModule as StorybookBackend;
type World = ReturnType<typeof convexTest>;

let world: World = createWorld();
let ids = new Map<string, string>();
/** The server's commit timestamp. Every write moves it on, and every Transition ends at it. */
let ts = 1;

function createWorld(): World {
  setEnv(backend.env ?? {});
  const test = convexTest(backend.schema, backend.modules as Record<string, () => Promise<any>>);
  backend.components?.(test as any);
  return test;
}

async function reset(documents: SeedDocument[], now: number) {
  setStoryNow(now);
  for (const connection of connections.values()) {
    connection.queries.clear();
  }
  world = createWorld();
  ids = new Map();
  convexAuthSessions = new Map();
  ts = 1;
  const ordered = insertionOrder(documents);
  await world.run(async (rawCtx) => {
    const ctx = backend.wrapSeedDb ? backend.wrapSeedDb(rawCtx as GenericMutationCtx<any>) : rawCtx;
    for (const document of ordered) {
      const id = await ctx.db.insert(document.table as any, resolveRefs(document.value, ids) as any);
      if (document.key) {
        ids.set(document.key, id);
      }
    }
  });
  return Object.fromEntries(ids);
}

/* ---------- Identity ---------- */

/** Convex Auth sessions made for this story's viewers, by user id. */
let convexAuthSessions = new Map<string, Promise<string>>();

/**
 * Signs a user in the way Convex Auth does after a sign-in method has checked them: the core
 * component opens a session and signs an access token. Its subject, the session id, is what
 * `getAuthUserId` looks up.
 */
function convexAuthSession(userId: string): Promise<string> {
  let session = convexAuthSessions.get(userId);
  if (!session) {
    const component = (componentsGeneric() as any)[backend.convexAuthComponent ?? 'auth'];
    session = world
      .run(async (ctx) => {
        const day = 60 * 60 * 24;
        const tokens = await ctx.runMutation(component.public._internal_dangerous_signIn, {
          claims: { method: 'storybook', profile: {} },
          componentPath: 'storybook',
          userId,
          accessTokenTtlSeconds: 60 * 60,
          refreshInactivityTimeoutSeconds: 30 * day,
          sessionMaxLifetimeSeconds: 30 * day,
        });
        return JSON.parse(atob(tokens.accessToken.split('.')[1].replaceAll('-', '+').replaceAll('_', '/'))).sub as string;
      })
      .catch((error: unknown) => {
        throw new Error(
          `Could not sign the story in through Convex Auth. Register its component in defineStorybookBackend: components: (t) => registerCore(t). (${describeError(error).message})`
        );
      });
    convexAuthSessions.set(userId, session);
  }
  return session;
}

async function resolveIdentity(identity: StoryIdentity | null) {
  if (!identity) {
    return null;
  }
  const { subject } = identity;
  if (isConvexAuthSubject(subject)) {
    const user = subject.$convexAuthUser;
    const userId = isSeedRef(user) ? (resolveRefs(user, ids) as string) : user;
    return { ...identity, subject: await convexAuthSession(userId) };
  }
  return { ...identity, subject: isSeedRef(subject) ? (resolveRefs(subject, ids) as string) : subject };
}

async function asViewer(identity: StoryIdentity | null) {
  const resolved = await resolveIdentity(identity);
  return resolved ? world.withIdentity(resolved as any) : world;
}

function decodeSubject(sub: string): StoryIdentity['subject'] {
  if (sub.startsWith('$convexAuthUser:')) {
    return { $convexAuthUser: decodeSubject(sub.slice('$convexAuthUser:'.length)) as string | { $seedRef: string } };
  }
  return sub.startsWith('$seedRef:') ? { $seedRef: sub.slice('$seedRef:'.length) } : sub;
}

/** The page's client sends a JWT; the addon's tokens are unsigned and carry the story's identity. */
function identityFromToken(token: string): StoryIdentity {
  const payload = token.split('.')[1];
  if (!payload) {
    throw new Error('The story token is not a JWT.');
  }
  const json = JSON.parse(atob(payload.replaceAll('-', '+').replaceAll('_', '/')));
  const { sub, iss, iat: _iat, exp: _exp, aud: _aud, ...claims } = json;
  return { ...claims, subject: decodeSubject(sub), issuer: iss };
}

/* ---------- Calling functions ---------- */

/** Only public functions can be called from a client, as on a real deployment. */
async function assertPublic(udfPath: string) {
  const [modulePath, exportName = 'default'] = udfPath.split(':');
  const suffix = `/${modulePath}.`;
  const key = Object.keys(backend.modules).find(
    (candidate) => candidate.includes('/convex/') && candidate.slice(candidate.lastIndexOf('/convex/') + 7).startsWith(suffix)
  );
  const module = key ? ((await backend.modules[key]()) as Record<string, { isPublic?: boolean }>) : undefined;
  if (!module?.[exportName]?.isPublic) {
    throw new Error(`Could not find public function for '${udfPath}'. Did you forget to run \`npx convex dev\`?`);
  }
}

async function run(kind: CallKind, udfPath: string, args: Value, identity: StoryIdentity | null, fromClient: boolean) {
  if (fromClient) {
    await assertPublic(udfPath);
  }
  const accessor = await asViewer(identity);
  const reference = makeFunctionReference<any>(udfPath);
  if (kind === 'query') {
    return await accessor.query(reference, args as any);
  }
  if (kind === 'mutation') {
    return await accessor.mutation(reference, args as any);
  }
  return await accessor.action(reference, args as any);
}

function describeError(error: unknown): { message: string; data?: JSONValue } {
  if (error instanceof Error && error.name === 'ConvexError' && 'data' in error) {
    const data = (error as Error & { data: Value }).data;
    return { message: `ConvexError: ${typeof data === 'string' ? data : JSON.stringify(convexToJson(data))}`, data: convexToJson(data) };
  }
  return { message: error instanceof Error ? `${error.name}: ${error.message}` : String(error) };
}

/* ---------- The sync protocol ---------- */

function encodeTs(value: number): string {
  const bytes = new Uint8Array(8);
  let rest = BigInt(value);
  for (let index = 0; index < 8; index += 1) {
    bytes[index] = Number(rest & 0xffn);
    rest >>= 8n;
  }
  return Base64.fromByteArray(bytes);
}

type Subscription = {
  udfPath: string;
  args: JSONValue;
  /** Pins a page's end once it is first read, so pages stay gapless as rows come and go (the real server's journal). */
  endCursor?: string;
  lastValue?: string;
};

type Connection = {
  id: number;
  version: { querySet: number; identity: number; ts: number };
  queries: Map<number, Subscription>;
  identity: StoryIdentity | null;
};

const connections = new Map<number, Connection>();

function send(connection: Connection, message: Record<string, unknown>) {
  post({ kind: 'socket-message', connection: connection.id, data: JSON.stringify(message) });
}

function argsWithPinnedEnd(subscription: Subscription): Value {
  const args = jsonToConvex(subscription.args) as Record<string, Value>;
  const paginationOpts = args.paginationOpts as Record<string, Value> | undefined;
  if (subscription.endCursor && paginationOpts && paginationOpts.endCursor === undefined) {
    return { ...args, paginationOpts: { ...paginationOpts, endCursor: subscription.endCursor } };
  }
  return args;
}

/** Runs one subscribed query and returns its modification, or nothing when its result has not changed. */
async function evaluate(connection: Connection, queryId: number, subscription: Subscription) {
  let modification: Record<string, unknown>;
  let fingerprint: string;
  try {
    const value = await run('query', subscription.udfPath, argsWithPinnedEnd(subscription), connection.identity, true);
    const json = convexToJson(value as Value);
    const page = value as { continueCursor?: string; isDone?: boolean; page?: unknown[] } | null;
    if (!subscription.endCursor && page && Array.isArray(page.page) && typeof page.continueCursor === 'string' && !page.isDone) {
      subscription.endCursor = page.continueCursor;
    }
    fingerprint = JSON.stringify(json);
    modification = { type: 'QueryUpdated', queryId, value: json, logLines: [], journal: null };
  } catch (error) {
    const { message, data } = describeError(error);
    fingerprint = `error:${message}:${JSON.stringify(data)}`;
    modification = {
      type: 'QueryFailed',
      queryId,
      errorMessage: message,
      logLines: [],
      journal: null,
      ...(data === undefined ? {} : { errorData: data }),
    };
  }
  if (fingerprint === subscription.lastValue) {
    return null;
  }
  subscription.lastValue = fingerprint;
  return modification;
}

async function transition(
  connection: Connection,
  modifications: Array<Record<string, unknown> | null>,
  next: Partial<Connection['version']> = {},
  always = false
) {
  const changed = modifications.filter((modification) => modification !== null);
  const endVersion = { ...connection.version, ts, ...next };
  if (!always && changed.length === 0 && endVersion.ts === connection.version.ts) {
    return;
  }
  const encode = (version: Connection['version']) => ({ ...version, ts: encodeTs(version.ts) });
  send(connection, {
    type: 'Transition',
    startVersion: encode(connection.version),
    endVersion: encode(endVersion),
    modifications: changed,
  });
  connection.version = endVersion;
}

/** After a write, every open client sees the new results in one Transition per connection. */
async function refreshAll() {
  for (const connection of connections.values()) {
    const modifications = [];
    for (const [queryId, subscription] of connection.queries) {
      modifications.push(await evaluate(connection, queryId, subscription));
    }
    await transition(connection, modifications);
  }
}

async function handleClientMessage(connection: Connection, message: any) {
  switch (message.type) {
    case 'Connect':
      return;
    case 'ModifyQuerySet': {
      if (message.baseVersion !== connection.version.querySet) {
        send(connection, { type: 'FatalError', error: `Query set version ${message.baseVersion} is out of step.` });
        return;
      }
      const modifications = [];
      for (const change of message.modifications) {
        if (change.type === 'Add') {
          const subscription: Subscription = { udfPath: change.udfPath, args: change.args[0] ?? {} };
          connection.queries.set(change.queryId, subscription);
          modifications.push(await evaluate(connection, change.queryId, subscription));
        } else {
          connection.queries.delete(change.queryId);
          modifications.push({ type: 'QueryRemoved', queryId: change.queryId });
        }
      }
      await transition(connection, modifications, { querySet: message.newVersion }, true);
      return;
    }
    case 'Authenticate': {
      try {
        connection.identity = message.tokenType === 'User' ? identityFromToken(message.value) : null;
        await resolveIdentity(connection.identity);
      } catch (error) {
        send(connection, {
          type: 'AuthError',
          error: describeError(error).message,
          baseVersion: message.baseVersion,
          authUpdateAttempted: true,
        });
        return;
      }
      const modifications = [];
      for (const [queryId, subscription] of connection.queries) {
        modifications.push(await evaluate(connection, queryId, subscription));
      }
      await transition(connection, modifications, { identity: message.baseVersion + 1 }, true);
      return;
    }
    case 'Mutation': {
      try {
        const result = await run('mutation', message.udfPath, jsonToConvex(message.args[0] ?? {}), connection.identity, true);
        ts += 1;
        send(connection, {
          type: 'MutationResponse',
          requestId: message.requestId,
          success: true,
          result: convexToJson(result as Value),
          ts: encodeTs(ts),
          logLines: [],
        });
      } catch (error) {
        const { message: text, data } = describeError(error);
        send(connection, {
          type: 'MutationResponse',
          requestId: message.requestId,
          success: false,
          result: text,
          logLines: [],
          ...(data === undefined ? {} : { errorData: data }),
        });
      }
      await refreshAll();
      return;
    }
    case 'Action': {
      try {
        const result = await run('action', message.udfPath, jsonToConvex(message.args[0] ?? {}), connection.identity, true);
        send(connection, { type: 'ActionResponse', requestId: message.requestId, success: true, result: convexToJson(result as Value), logLines: [] });
      } catch (error) {
        const { message: text, data } = describeError(error);
        send(connection, {
          type: 'ActionResponse',
          requestId: message.requestId,
          success: false,
          result: text,
          logLines: [],
          ...(data === undefined ? {} : { errorData: data }),
        });
      }
      ts += 1;
      await refreshAll();
      return;
    }
    default:
      return;
  }
}

/* ---------- Scheduled functions ---------- */

/*
 * convex-test runs scheduled functions on timers. Once a timer has fired, wait for the function to
 * finish and push the new results, as a deployment would after the scheduled mutation commits.
 */
const nativeSetTimeout = globalThis.setTimeout;
let refreshQueued = false;
globalThis.setTimeout = ((callback: (...args: unknown[]) => void, delay?: number, ...args: unknown[]) =>
  nativeSetTimeout(() => {
    callback(...args);
    if (!refreshQueued) {
      refreshQueued = true;
      enqueue(async () => {
        refreshQueued = false;
        await world.finishInProgressScheduledFunctions();
        ts += 1;
        await refreshAll();
      });
    }
  }, delay)) as typeof setTimeout;

async function settle() {
  await world.finishAllScheduledFunctions(() => undefined);
  ts += 1;
  await refreshAll();
}

/* ---------- Messages from the page ---------- */

function post(message: WorkerToPage) {
  self.postMessage(message);
}

let lane: Promise<void> = Promise.resolve();
function enqueue(task: () => Promise<void>) {
  lane = lane.then(task).catch((error) => console.error('[storybook-addon-convex]', error));
}

async function reply(id: number, task: () => Promise<unknown>) {
  try {
    const result = await task();
    post({ kind: 'reply', id, ok: true, result: convexToJson((result ?? null) as Value) });
  } catch (error) {
    const { message, data } = describeError(error);
    post({ kind: 'reply', id, ok: false, error: message, ...(data === undefined ? {} : { errorData: data }) });
  }
}

async function dumpTables() {
  return await world.run(async (ctx) => {
    const tables: Record<string, Value> = {};
    for (const table of Object.keys((backend.schema as any).tables)) {
      tables[table] = (await ctx.db.query(table as any).collect()) as Value;
    }
    return tables;
  });
}

self.addEventListener('message', (event: MessageEvent<PageToWorker>) => {
  const message = event.data;
  enqueue(async () => {
    switch (message.kind) {
      case 'reset':
        return await reply(message.id, () => reset(message.documents, message.now));
      case 'socket-open':
        connections.set(message.connection, {
          id: message.connection,
          version: { querySet: 0, identity: 0, ts: 0 },
          queries: new Map(),
          identity: null,
        });
        return;
      case 'socket-close':
        connections.delete(message.connection);
        return;
      case 'socket-send': {
        const connection = connections.get(message.connection);
        if (connection) {
          await handleClientMessage(connection, JSON.parse(message.data));
        }
        return;
      }
      case 'call':
        return await reply(message.id, async () => {
          const result = await run(message.call, message.name, jsonToConvex(message.args), message.identity, false);
          if (message.call !== 'query') {
            ts += 1;
            await refreshAll();
          }
          return result;
        });
      case 'settle':
        return await reply(message.id, settle);
      case 'tables':
        return await reply(message.id, dumpTables);
    }
  });
});

// The client reconnects after a minute without a word from the server.
setInterval(() => {
  for (const connection of connections.values()) {
    send(connection, { type: 'Ping' });
  }
}, 20_000);

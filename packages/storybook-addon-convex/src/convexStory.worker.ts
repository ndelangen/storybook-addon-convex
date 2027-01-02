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

import { NEVER_ANSWER } from './backend';
import type { StorybookBackend } from './backend';
import { STORY_ISSUER, isConvexAuthSubject } from './messages';
import type { CallKind, FetchRequest, FetchResponse, PageToWorker, ResetMessage, StoryIdentity, WorkerToPage } from './messages';
import { resetMutationHistory } from './mutationHistory';
import { insertionOrder, isSeedRef, resolveRefs } from './seed';

const backend = backendModule as StorybookBackend;
type World = ReturnType<typeof convexTest>;

let world: World = createWorld({});
let ids = new Map<string, string>();
/** The server's commit timestamp. Every write moves it on, and every Transition ends at it. */
let ts = 1;

function createWorld(env: Record<string, string>): World {
  setEnv({ ...backend.env, ...env });
  const test = convexTest(backend.schema, backend.modules as Record<string, () => Promise<any>>);
  backend.components?.(test as any);
  return test;
}

/**
 * A fresh database with the story's rows. Pages that are already open, such as when a play
 * function resets the database, stay subscribed and hear their queries answered afresh.
 */
async function reset({ documents, now, elapsed, env }: ResetMessage) {
  setStoryNow(now);
  world = createWorld(env);
  ids = new Map();
  convexAuthSessions = new Map();
  resetMutationHistory(completedMutations, connections.values());
  const ordered = insertionOrder(documents);
  await world.run(async (rawCtx) => {
    const ctx = backend.wrapSeedDb ? backend.wrapSeedDb(rawCtx as GenericMutationCtx<any>) : rawCtx;
    for (const document of ordered) {
      if (!document.value) {
        continue;
      }
      const value = resolveRefs(document.value, ids) as Record<string, Value>;
      const custom = await backend.insertSeedRow?.(ctx as GenericMutationCtx<any>, {
        table: document.table,
        key: document.key,
        value,
      });
      const inserted = custom ?? (await ctx.db.insert(document.table as any, value as any));
      const id = typeof inserted === 'string' ? inserted : inserted.id;
      if (document.key) {
        ids.set(document.key, id);
      }
      if (typeof inserted !== 'string') {
        for (const [key, related] of Object.entries(inserted.keys ?? {})) {
          ids.set(key, related);
        }
      }
    }
    // Patches run in the order they are listed, after every row exists.
    for (const document of documents) {
      if (document.patch) {
        const id = ids.get(document.key!);
        if (!id) {
          throw new Error(`A seed patch names ${document.table} "${document.key}", which no row has.`);
        }
        await ctx.db.patch(document.table as any, id as any, resolveRefs(document.patch, ids) as any);
      }
    }
  });
  setStoryNow(now + elapsed);
  for (const connection of connections.values()) {
    for (const subscription of connection.queries.values()) {
      subscription.lastAnswer = undefined;
      subscription.endCursor = undefined;
    }
  }
  ts += 1;
  await refreshAll();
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
        return decodeJwtPayload(tokens.accessToken).sub as string;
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

/** The identity with every seed reference in its subject replaced by the id it stands for. */
async function resolveIdentity(identity: StoryIdentity | null): Promise<StoryIdentity | null> {
  if (!identity) {
    return null;
  }
  const { subject } = identity;
  if (isConvexAuthSubject(subject)) {
    const user = subject.$convexAuthUser;
    const userId = isSeedRef(user) ? (resolveRefs(user, ids) as string) : user;
    return { ...identity, subject: await convexAuthSession(userId) };
  }
  const parts = Array.isArray(subject) ? subject : [subject];
  return { ...identity, subject: parts.map((part) => (isSeedRef(part) ? resolveRefs(part, ids) : part)).join('') };
}

async function asViewer(identity: StoryIdentity | null) {
  const resolved = await resolveIdentity(identity);
  // The same issuer as the page's token, so a viewer has one tokenIdentifier everywhere.
  return resolved ? world.withIdentity({ issuer: STORY_ISSUER, ...resolved } as any) : world;
}

function decodeJwtPayload(token: string): Record<string, unknown> {
  const payload = token.split('.')[1];
  if (!payload) {
    throw new Error('The story token is not a JWT.');
  }
  const bytes = Uint8Array.from(atob(payload.replaceAll('-', '+').replaceAll('_', '/')), (char) => char.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}

/** The page's client sends a JWT; the addon's tokens are unsigned and carry the story's identity. */
function identityFromToken(token: string): StoryIdentity {
  const { sub, storybook_subject, iss, iat: _iat, exp: _exp, aud: _aud, ...claims } = decodeJwtPayload(token);
  const subject = storybook_subject === undefined ? sub : storybook_subject;
  if (subject === undefined) {
    throw new Error('The story token names no subject.');
  }
  return { ...claims, subject: subject as StoryIdentity['subject'], issuer: iss as string };
}

/* ---------- Calling functions ---------- */

/** The functions folder as the module keys spell it: where the shallowest `_generated` folder is. */
const modulesRoot = (() => {
  const depth = (path: string) => path.split('_generated', 1)[0].split('/').length;
  const [generated] = Object.keys(backend.modules)
    .filter((path) => path.includes('/_generated/'))
    .sort((a, b) => depth(a) - depth(b));
  return generated === undefined ? undefined : generated.slice(0, generated.indexOf('_generated/'));
})();

/** Only public functions can be called from a client, as on a real deployment. */
async function assertPublic(udfPath: string) {
  const [modulePath, exportName = 'default'] = udfPath.split(':');
  const loader = ['.ts', '.js', '.tsx', '.jsx', '.mjs']
    .map((extension) => backend.modules[`${modulesRoot}${modulePath}${extension}`])
    .find((candidate) => typeof candidate === 'function');
  // A Map, not an object lookup: the name comes from the page, so `__proto__` must not reach an export.
  const module = typeof loader === 'function' ? new Map(Object.entries((await loader()) as Record<string, unknown>)) : undefined;
  const exported = module?.get(exportName) as ((..._: unknown[]) => unknown) & { isPublic?: boolean } | undefined;
  if (typeof exported !== 'function' || !exported.isPublic) {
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

/* By name, not instanceof: the functions and this module may hold different copies of convex/values. */
function isConvexError(error: unknown): error is Error & { data: Value } {
  return error instanceof Error && error.name === 'ConvexError' && 'data' in error;
}

function describeError(error: unknown): { message: string; data?: JSONValue } {
  if (isConvexError(error)) {
    const { data } = error;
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
  lastAnswer?: string;
};

type Connection = {
  id: number;
  /** The client's session, which outlives a reconnect: a mutation it sends again is answered from `completedMutations`. */
  sessionId: string | null;
  queryMode: string | undefined;
  version: { querySet: number; identity: number; ts: number };
  queries: Map<number, Subscription>;
  identity: StoryIdentity | null;
};

const connections = new Map<number, Connection>();

/* A reconnecting client sends again every mutation it hasn't seen commit, as it would to a deployment, which runs each once. */
const completedMutations = new Map<string, Map<number, Record<string, unknown>>>();

function send(connection: Connection, message: Record<string, unknown>) {
  post({ kind: 'socket-message', connection: connection.id, data: JSON.stringify(message) });
}

function argsWithPinnedEnd(subscription: Subscription): Record<string, Value> {
  const args = jsonToConvex(subscription.args) as Record<string, Value>;
  const paginationOpts = args.paginationOpts as Record<string, Value> | undefined;
  if (subscription.endCursor && paginationOpts && paginationOpts.endCursor === undefined) {
    return { ...args, paginationOpts: { ...paginationOpts, endCursor: subscription.endCursor } };
  }
  return args;
}

type Page = { page: unknown[]; continueCursor: string; isDone: boolean };

function isPage(value: unknown): value is Page {
  const page = value as Partial<Page> | null;
  return !!page && Array.isArray(page.page) && typeof page.continueCursor === 'string';
}

/**
 * A page keeps the range it first read, as a deployment's journal keeps it: its end is pinned at the
 * cursor it first reported, or, for a page that read to the end, at the end itself, so it grows with
 * new rows rather than pushing them onto the next page. A pinned row that is deleted still ends the
 * range: convex-test then reports the page as done, so the pinned end stands in for it.
 */
function keepPageEnd(subscription: Subscription, value: unknown) {
  if (!isPage(value)) {
    return value;
  }
  if (!subscription.endCursor) {
    subscription.endCursor = value.continueCursor;
    return value;
  }
  if (subscription.endCursor !== '_end_cursor' && value.continueCursor !== subscription.endCursor) {
    return { ...value, continueCursor: subscription.endCursor, isDone: false };
  }
  return value;
}

function journalEnd(journal: unknown): string | undefined {
  if (typeof journal !== 'string') {
    return undefined;
  }
  try {
    const { endCursor } = JSON.parse(journal) as { endCursor?: unknown };
    return typeof endCursor === 'string' ? endCursor : undefined;
  } catch {
    return undefined;
  }
}

/** The query as the story's query mode answers it. */
async function answer(connection: Connection, subscription: Subscription, args: Record<string, Value>) {
  const runQuery = () => run('query', subscription.udfPath, args, connection.identity, true) as Promise<Value>;
  if (connection.queryMode === undefined) {
    return await runQuery();
  }
  const mode = backend.queryModes?.[connection.queryMode];
  if (!mode) {
    throw new Error(`The story's queryMode "${connection.queryMode}" is not one of the backend's queryModes.`);
  }
  return await mode({
    udfPath: subscription.udfPath,
    args,
    identity: await resolveIdentity(connection.identity),
    run: runQuery,
    query: (udfPath, queryArgs) => run('query', udfPath, queryArgs, connection.identity, true) as Promise<Value>,
  });
}

/** Runs one subscribed query and returns its modification, or nothing when its answer has not changed. */
async function evaluate(connection: Connection, queryId: number, subscription: Subscription) {
  let modification: Record<string, unknown>;
  let fingerprint: string;
  try {
    const value = await answer(connection, subscription, argsWithPinnedEnd(subscription));
    if (value === NEVER_ANSWER) {
      return null;
    }
    const json = convexToJson(keepPageEnd(subscription, value) as Value);
    fingerprint = JSON.stringify(json);
    modification = {
      type: 'QueryUpdated',
      queryId,
      value: json,
      logLines: [],
      journal: subscription.endCursor ? JSON.stringify({ endCursor: subscription.endCursor }) : null,
    };
  } catch (error) {
    const { message, data } = describeError(error);
    fingerprint = `error:${message}:${JSON.stringify(data ?? null)}`;
    modification = {
      type: 'QueryFailed',
      queryId,
      errorMessage: message,
      logLines: [],
      journal: null,
      ...(data === undefined ? {} : { errorData: data }),
    };
  }
  if (fingerprint === subscription.lastAnswer) {
    return null;
  }
  subscription.lastAnswer = fingerprint;
  return modification;
}

function transition(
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

async function evaluateAll(connection: Connection) {
  const modifications = [];
  for (const [queryId, subscription] of connection.queries) {
    modifications.push(await evaluate(connection, queryId, subscription));
  }
  return modifications;
}

/** After a write, every open client hears the new answers in one Transition. */
async function refreshAll() {
  for (const connection of connections.values()) {
    transition(connection, await evaluateAll(connection));
  }
}

type ClientMessage =
  | { type: 'Connect'; sessionId: string }
  | {
      type: 'ModifyQuerySet';
      baseVersion: number;
      newVersion: number;
      modifications: Array<
        | { type: 'Add'; queryId: number; udfPath: string; args: JSONValue[]; journal?: string }
        | { type: 'Remove'; queryId: number }
      >;
    }
  | { type: 'Authenticate'; tokenType: 'User' | 'None' | 'Admin'; value?: string; baseVersion: number }
  | { type: 'Mutation' | 'Action'; requestId: number; udfPath: string; args: JSONValue[] }
  | { type: 'Event' };

async function respond(connection: Connection, message: Extract<ClientMessage, { type: 'Mutation' | 'Action' }>) {
  const kind = message.type === 'Mutation' ? 'mutation' : 'action';
  const responseType = message.type === 'Mutation' ? 'MutationResponse' : 'ActionResponse';
  const completed = connection.sessionId === null ? undefined : completedMutations.get(connection.sessionId);
  const earlier = kind === 'mutation' ? completed?.get(message.requestId) : undefined;
  if (earlier) {
    send(connection, earlier);
    // The client settles a replayed mutation only on the Transition after it, even at an unchanged timestamp.
    transition(connection, [], {}, true);
    return;
  }
  let response: Record<string, unknown>;
  try {
    const result = await run(kind, message.udfPath, jsonToConvex(message.args[0] ?? {}), connection.identity, true);
    ts += 1;
    response = {
      type: responseType,
      requestId: message.requestId,
      success: true,
      result: convexToJson(result as Value),
      logLines: [],
      ...(kind === 'mutation' ? { ts: encodeTs(ts) } : {}),
    };
  } catch (error) {
    ts += 1;
    const { message: text, data } = describeError(error);
    response = {
      type: responseType,
      requestId: message.requestId,
      success: false,
      result: text,
      logLines: [],
      ...(data === undefined ? {} : { errorData: data }),
    };
  }
  if (kind === 'mutation') {
    completed?.set(message.requestId, response);
    // A mutation resolves once the Transition after its response reaches its timestamp, with its new answers.
    send(connection, response);
    await refreshAll();
    return;
  }
  // An action resolves on its response, so the answers its writes changed go first, as a deployment has pushed them by then.
  await refreshAll();
  send(connection, response);
}

async function handleModifyQuerySet(connection: Connection, message: Extract<ClientMessage, { type: 'ModifyQuerySet' }>) {
  if (message.baseVersion !== connection.version.querySet) {
    send(connection, { type: 'FatalError', error: `Query set version ${message.baseVersion} is out of step.` });
    return;
  }
  const modifications = [];
  for (const change of message.modifications) {
    if (change.type === 'Remove') {
      connection.queries.delete(change.queryId);
      modifications.push({ type: 'QueryRemoved', queryId: change.queryId });
      continue;
    }
    // A client that reconnects resends each page's journal, so the page keeps the range it had.
    const subscription: Subscription = { udfPath: change.udfPath, args: change.args[0] ?? {}, endCursor: journalEnd(change.journal) };
    connection.queries.set(change.queryId, subscription);
    modifications.push(await evaluate(connection, change.queryId, subscription));
  }
  transition(connection, modifications, { querySet: message.newVersion }, true);
}

async function handleAuthenticate(connection: Connection, message: Extract<ClientMessage, { type: 'Authenticate' }>) {
  try {
    const identity = message.tokenType === 'User' && message.value ? identityFromToken(message.value) : null;
    await resolveIdentity(identity);
    connection.identity = identity;
  } catch (error) {
    // A deployment drops the refused identity too; the client reconnects and signs in again.
    // The page then renders signed out, so say why where the story's author will look.
    console.error(`Storybook Convex: the story's viewer was refused: ${describeError(error).message}`);
    connection.identity = null;
    send(connection, { type: 'AuthError', error: describeError(error).message, baseVersion: message.baseVersion, authUpdateAttempted: true });
    return;
  }
  for (const subscription of connection.queries.values()) {
    subscription.lastAnswer = undefined;
  }
  transition(connection, await evaluateAll(connection), { identity: message.baseVersion + 1 }, true);
}

async function handleClientMessage(connection: Connection, message: ClientMessage) {
  switch (message.type) {
    case 'Connect':
      connection.sessionId = message.sessionId;
      if (!completedMutations.has(message.sessionId)) {
        completedMutations.set(message.sessionId, new Map());
      }
      return;
    case 'ModifyQuerySet':
      return await handleModifyQuerySet(connection, message);
    case 'Authenticate':
      return await handleAuthenticate(connection, message);
    case 'Mutation':
    case 'Action':
      return await respond(connection, message);
    default:
      return;
  }
}

/* ---------- Scheduled functions ---------- */

/*
 * convex-test runs scheduled functions on timers. Once a timer has fired, wait for the functions it
 * started and push their results, as a deployment would once a scheduled mutation commits. Every
 * timer goes through this, but a refresh that finds the same answers sends nothing.
 */
const nativeSetTimeout = globalThis.setTimeout;
let refreshQueued = false;
globalThis.setTimeout = ((callback: (...args: unknown[]) => void, delay?: number, ...args: unknown[]) =>
  nativeSetTimeout(() => {
    try {
      callback(...args);
    } finally {
      queueScheduledRefresh();
    }
  }, delay)) as typeof setTimeout;

function queueScheduledRefresh() {
  if (connections.size === 0 || refreshQueued) {
    return;
  }
  refreshQueued = true;
  enqueue(async () => {
    refreshQueued = false;
    // Bounded, so a scheduled function that never settles, or keeps rescheduling itself, can't hold up every later message.
    await Promise.race([world.finishInProgressScheduledFunctions(), new Promise((resolve) => nativeSetTimeout(resolve, 1000))]);
    ts += 1;
    await refreshAll();
  });
}

async function settle() {
  await world.finishAllScheduledFunctions(() => undefined);
  ts += 1;
  await refreshAll();
}

/* ---------- HTTP actions ---------- */

async function fetchHttp({ path, method, headers, body }: FetchRequest): Promise<FetchResponse> {
  const response = await world.fetch(path, { method, headers, ...(body === null ? {} : { body }) });
  const result = {
    status: response.status,
    statusText: response.statusText,
    headers: [...response.headers.entries()],
    body: await response.text(),
  };
  ts += 1;
  await refreshAll();
  return result;
}

/* ---------- Messages from the page ---------- */

function post(message: WorkerToPage) {
  self.postMessage(message);
}

let lane: Promise<void> = Promise.resolve();
/** One message at a time: a write and the answers it changes never interleave with another client's. */
function enqueue(task: () => Promise<void> | void) {
  lane = lane.then(task).catch((error) => console.error('[storybook-addon-convex]', error));
}

async function reply(id: number, task: () => Promise<unknown>) {
  let message: WorkerToPage;
  try {
    const result = await task();
    message = { kind: 'reply', id, ok: true, result: convexToJson((result ?? null) as Value) };
  } catch (error) {
    const { message: text, data } = describeError(error);
    message = { kind: 'reply', id, ok: false, error: text, ...(data === undefined ? {} : { errorData: data }) };
  }
  try {
    post(message);
  } catch (error) {
    // A result the page can't receive must still answer, or the caller waits forever.
    post({ kind: 'reply', id, ok: false, error: describeError(error).message });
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

async function handle(message: PageToWorker) {
  switch (message.kind) {
    case 'reset':
      return await reply(message.id, () => reset(message));
    case 'socket-open':
      connections.set(message.connection, {
        id: message.connection,
        sessionId: null,
        queryMode: message.queryMode,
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
      if (!connection) {
        return;
      }
      try {
        await handleClientMessage(connection, JSON.parse(message.data) as ClientMessage);
      } catch (error) {
        // A message the server can't handle ends the connection, so the client reconnects and sends its open calls again.
        console.error('[storybook-addon-convex]', error);
        send(connection, { type: 'FatalError', error: describeError(error).message });
      }
      return;
    }
    case 'call':
      return await reply(message.id, async () => {
        try {
          return await run(message.call, message.name, jsonToConvex(message.args), message.identity, false);
        } finally {
          // An action can commit a mutation before throwing.
          if (message.call !== 'query') {
            ts += 1;
            await refreshAll();
          }
        }
      });
    case 'fetch':
      return await reply(message.id, () => fetchHttp(message));
    case 'settle':
      return await reply(message.id, settle);
    case 'tables':
      return await reply(message.id, dumpTables);
    case 'ping':
      return await reply(message.id, async () => null);
  }
}

self.addEventListener('message', (event: MessageEvent<PageToWorker>) => {
  if (event.origin && event.origin !== self.location.origin) {
    return;
  }
  const message = event.data;
  enqueue(() => handle(message));
});

// The client reconnects after a minute without a word from the server.
setInterval(() => {
  for (const connection of connections.values()) {
    send(connection, { type: 'Ping' });
  }
}, 20_000);

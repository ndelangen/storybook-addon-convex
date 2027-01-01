import type { TestConvex } from 'convex-test';
import type { GenericMutationCtx, GenericSchema, SchemaDefinition } from 'convex/server';
import type { Value } from 'convex/values';

import type { StoryIdentity } from './messages';

/** A query mode's answer that leaves the query loading, as if the server never answered. */
export const NEVER_ANSWER: unique symbol = Symbol.for('storybook-addon-convex/never-answer');

/** A subscribed query, as a query mode sees it. */
export type QueryModeRequest = {
  /** The function's path, such as `tasks:list`. Compare with `getFunctionName(api.tasks.list)`. */
  udfPath: string;
  args: Record<string, Value>;
  /** The connection's viewer, with seed references resolved. */
  identity: StoryIdentity | null;
  /** Runs this query as usual. */
  run: () => Promise<Value>;
  /** Runs another public query as the same viewer. */
  query: (udfPath: string, args: Record<string, Value>) => Promise<Value>;
};

/**
 * Decides how a story's page hears one subscribed query: return `request.run()` to answer as usual,
 * another value to stand in for it, or `NEVER_ANSWER` to keep it loading.
 */
export type QueryMode = (request: QueryModeRequest) => Promise<Value | typeof NEVER_ANSWER> | Value | typeof NEVER_ANSWER;

/** One seed row, with its references already resolved. */
export type SeedInsert = { table: string; key?: string; value: Record<string, Value> };

export type StorybookBackend = {
  /** The app's `convex/schema.ts` default export. */
  schema: SchemaDefinition<GenericSchema, boolean>;
  /** Every function module, as `import.meta.glob('../convex/**\/*.ts')`. It must include `_generated`. */
  modules: Record<string, () => Promise<unknown>>;
  /** Registers components, for example `(t) => aggregate.register(t, 'leaderboard')`. */
  components?: (t: TestConvex<SchemaDefinition<GenericSchema, boolean>>) => void;
  /** `process.env` as the functions see it. A story's `env` adds to it. */
  env?: Record<string, string>;
  /**
   * Wraps the seeding context, so derived tables are filled the way real writes fill them.
   * With convex-helpers' Triggers: `triggers.wrapDB`.
   */
  wrapSeedDb?: (ctx: GenericMutationCtx<any>) => GenericMutationCtx<any>;
  /**
   * Inserts one seed row, for a table whose rows the app always writes through a helper (one that
   * fills in related rows, say). Return the new id, or `{ id, keys }` to name related rows it made,
   * so other rows and seed patches can point at them. Return `undefined` to insert the row as usual.
   */
  insertSeedRow?: (
    ctx: GenericMutationCtx<any>,
    row: SeedInsert
  ) => Promise<string | { id: string; keys?: Record<string, string> } | undefined>;
  /**
   * Named ways a story's page hears its queries, picked with the story's `queryMode` parameter.
   * For example, a mode that keeps every page query loading, to show loading states.
   */
  queryModes?: Record<string, QueryMode>;
  /**
   * Where Convex Auth's core component is mounted, when it isn't `auth`. Stories signed in with
   * `convexAuthUser()` get a session there. Register the component in `components` with
   * `registerCore` from `@convex-dev/auth/test`.
   */
  convexAuthComponent?: string;
};

/** The worker-side setup of the addon. Lives in its own file, which only the worker imports. */
export function defineStorybookBackend(backend: StorybookBackend): StorybookBackend {
  return backend;
}

import type { TestConvex } from 'convex-test';
import type { GenericMutationCtx, GenericSchema, SchemaDefinition } from 'convex/server';

export type StorybookBackend = {
  /** The app's `convex/schema.ts` default export. */
  schema: SchemaDefinition<GenericSchema, boolean>;
  /** Every function module, as `import.meta.glob('../convex/**\/*.ts')`. It must include `_generated`. */
  modules: Record<string, () => Promise<unknown>>;
  /** Registers components, for example `(t) => aggregate.register(t, 'leaderboard')`. */
  components?: (t: TestConvex<SchemaDefinition<GenericSchema, boolean>>) => void;
  /** `process.env` as the functions see it. */
  env?: Record<string, string>;
  /**
   * Wraps the seeding context, so derived tables are filled the way real writes fill them.
   * With convex-helpers' Triggers: `(ctx) => triggers.wrapDB(ctx)`.
   */
  wrapSeedDb?: (ctx: GenericMutationCtx<any>) => GenericMutationCtx<any>;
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

// Runs inside each story's worker. It lists what makes up the backend: the same schema, function
// modules and components that `npx convex dev` deploys.
import { register as registerAggregate } from '@convex-dev/aggregate/test';
import { registerCore } from '@convex-dev/auth/test';
import { getFunctionName } from 'convex/server';
import { NEVER_ANSWER, defineStorybookBackend } from 'storybook-addon-convex/backend';

import schema from '../convex/schema';
import { api } from '../convex/_generated/api';
import { triggers } from '../convex/functions';

export default defineStorybookBackend({
  schema,
  modules: import.meta.glob(['../convex/**/*.ts', '!../convex/**/*.test.ts', '!../convex/**/*.d.ts']),
  // The same names as in convex/convex.config.ts.
  components: (t) => {
    registerCore(t, 'auth');
    registerAggregate(t, 'taskCounts');
  },
  // Seeds write through the app's triggers, so comment counts and the task counts aggregate
  // start out in step with the seeded rows.
  wrapSeedDb: triggers.wrapDB,
  // `process.env` as the functions see it. A story's `env` parameter adds to this.
  env: { APP_NAME: 'Task board' },
  // Stories pick one with `queryMode`, to show states a live backend rarely holds still for.
  queryModes: {
    // Every query stays loading, as on a slow connection.
    loading: () => NEVER_ANSWER,
    // The board's size is off by one, as right after another tab added a task.
    oneMoreTask: async ({ udfPath, run }) => {
      const answer = await run();
      return udfPath === getFunctionName(api.deployment.info) ? { ...(answer as object), taskCount: (answer as { taskCount: number }).taskCount + 1 } : answer;
    },
  },
});

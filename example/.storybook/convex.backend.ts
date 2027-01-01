// Runs inside each story's worker. It lists what makes up the backend: the same schema, function
// modules and components that `npx convex dev` deploys.
import { register as registerAggregate } from '@convex-dev/aggregate/test';
import { registerCore } from '@convex-dev/auth/test';
import { defineStorybookBackend } from 'storybook-addon-convex/backend';

import schema from '../convex/schema';
import { triggers } from '../convex/functions';

export default defineStorybookBackend({
  schema,
  modules: import.meta.glob(['../convex/**/*.ts', '!../convex/**/*.test.ts']),
  // The same names as in convex/convex.config.ts.
  components: (t) => {
    registerCore(t, 'auth');
    registerAggregate(t, 'taskCounts');
  },
  // Seeds write through the app's triggers, so comment counts and the task counts aggregate
  // start out in step with the seeded rows.
  wrapSeedDb: triggers.wrapDB,
});

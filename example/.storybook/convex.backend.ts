// Runs inside each story's worker. It lists what makes up the backend: the same schema and
// function modules that `npx convex dev` deploys.
import { defineStorybookBackend } from 'storybook-addon-convex/backend';

import schema from '../convex/schema';

export default defineStorybookBackend({
  schema,
  modules: import.meta.glob(['../convex/**/*.ts', '!../convex/**/*.test.ts']),
});

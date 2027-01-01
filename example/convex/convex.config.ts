import aggregate from '@convex-dev/aggregate/convex.config.js';
import auth from '@convex-dev/auth/convex.config.js';
import { defineApp } from 'convex/server';

const app = defineApp();
app.use(auth);
app.use(aggregate, { name: 'taskCounts' });

export default app;

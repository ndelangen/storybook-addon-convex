import { api } from './_generated/api';
import { v } from 'convex/values';
import { action, query } from './_generated/server';

/** What the deployment knows about itself: its name from the environment, the clock, and the board's size. */
export const info = query({
  args: {},
  returns: v.object({ appName: v.union(v.string(), v.null()), now: v.number(), firstUserCreated: v.union(v.number(), v.null()), taskCount: v.number() }),
  handler: async (ctx) => {
    const firstUser = await ctx.db.query('users').first();
    const tasks = await ctx.db.query('tasks').take(500);
    return {
      appName: process.env.APP_NAME ?? null,
      now: Date.now(),
      firstUserCreated: firstUser?._creationTime ?? null,
      taskCount: tasks.length,
    };
  },
});

/** Tries to reach the internet, which a story's backend never may, and says how that went. */
export const reachOut = action({
  args: {},
  returns: v.string(),
  handler: async () => {
    try {
      await fetch('https://example.com/');
      return 'reached the internet';
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  },
});

/** The comment commits even when the next step of the action fails. */
export const commentThenFail = action({
  args: { taskId: v.id('tasks') },
  handler: async (ctx, { taskId }): Promise<never> => {
    await ctx.runMutation(api.comments.add, { taskId, body: 'Ready for review.' });
    throw new Error('Notification failed');
  },
});

import { v } from 'convex/values';
import { internalMutation, query } from './_generated/server';
import { ANY_MEMBER, requireMember } from './lib';

/** Scheduled by the task mutations, so the feed fills in just after the change. */
export const record = internalMutation({
  args: { projectId: v.id('projects'), actorId: v.id('users'), message: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await ctx.db.insert('activity', args);
    return null;
  },
});

export const recent = query({
  args: { projectId: v.id('projects') },
  handler: async (ctx, { projectId }) => {
    await requireMember(ctx, projectId, ANY_MEMBER);
    const rows = await ctx.db
      .query('activity')
      .withIndex('by_project', (q) => q.eq('projectId', projectId))
      .order('desc')
      .take(8);
    return await Promise.all(
      rows.map(async (row) => {
        const actor = await ctx.db.get('users', row.actorId);
        return { _id: row._id, actor: actor?.name ?? 'Someone', message: row.message };
      })
    );
  },
});

import { paginationOptsValidator } from 'convex/server';
import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc } from './_generated/dataModel';
import type { QueryCtx } from './_generated/server';
import { query } from './_generated/server';
import { mutation, taskCounts } from './functions';
import { ANY_MEMBER, EDITORS, requireMember } from './lib';
import { taskStatus } from './schema';

async function withAssignee(ctx: QueryCtx, task: Doc<'tasks'>) {
  const assignee = task.assigneeId ? await ctx.db.get('users', task.assigneeId) : null;
  return {
    _id: task._id,
    title: task.title,
    status: task.status,
    commentCount: task.commentCount,
    assignee: assignee && { _id: assignee._id, name: assignee.name, color: assignee.color },
  };
}

/** One column of the board, newest first, a page at a time. */
export const listByStatus = query({
  args: { projectId: v.id('projects'), status: taskStatus, paginationOpts: paginationOptsValidator },
  handler: async (ctx, { projectId, status, paginationOpts }) => {
    await requireMember(ctx, projectId, ANY_MEMBER);
    const result = await ctx.db
      .query('tasks')
      .withIndex('by_project_and_status', (q) => q.eq('projectId', projectId).eq('status', status))
      .order('desc')
      .paginate(paginationOpts);
    return { ...result, page: await Promise.all(result.page.map((task) => withAssignee(ctx, task))) };
  },
});

/** How many tasks each column holds, read from the `taskCounts` aggregate rather than by counting rows. */
export const counts = query({
  args: { projectId: v.id('projects') },
  handler: async (ctx, { projectId }) => {
    await requireMember(ctx, projectId, ANY_MEMBER);
    const count = (status: Doc<'tasks'>['status']) => taskCounts.count(ctx, { namespace: [projectId, status] });
    const [todo, doing, done] = await Promise.all([count('todo'), count('doing'), count('done')]);
    return { todo, doing, done };
  },
});

/** Tasks whose title matches every word typed, best match first. */
export const search = query({
  args: { projectId: v.id('projects'), text: v.string() },
  handler: async (ctx, { projectId, text }) => {
    await requireMember(ctx, projectId, ANY_MEMBER);
    if (!text.trim()) {
      return [];
    }
    const tasks = await ctx.db
      .query('tasks')
      .withSearchIndex('search_title', (q) => q.search('title', text).eq('projectId', projectId))
      .take(10);
    return await Promise.all(tasks.map((task) => withAssignee(ctx, task)));
  },
});

export const create = mutation({
  args: { projectId: v.id('projects'), title: v.string() },
  returns: v.id('tasks'),
  handler: async (ctx, { projectId, title }) => {
    const { viewer } = await requireMember(ctx, projectId, EDITORS);
    const trimmed = title.trim();
    if (trimmed.length === 0 || trimmed.length > 120) {
      throw new ConvexError({ code: 'invalid', message: 'A title needs 1 to 120 characters.' });
    }
    const taskId = await ctx.db.insert('tasks', {
      projectId,
      title: trimmed,
      status: 'todo',
      createdBy: viewer._id,
      commentCount: 0,
    });
    await ctx.scheduler.runAfter(0, internal.activity.record, {
      projectId,
      actorId: viewer._id,
      message: `added “${trimmed}”`,
    });
    return taskId;
  },
});

export const setStatus = mutation({
  args: { taskId: v.id('tasks'), status: taskStatus },
  returns: v.null(),
  handler: async (ctx, { taskId, status }) => {
    const task = await ctx.db.get('tasks', taskId);
    if (!task) {
      throw new ConvexError({ code: 'not_found', message: 'That task is gone.' });
    }
    const { viewer } = await requireMember(ctx, task.projectId, EDITORS);
    if (task.status === status) {
      return null;
    }
    await ctx.db.patch('tasks', taskId, { status });
    await ctx.scheduler.runAfter(0, internal.activity.record, {
      projectId: task.projectId,
      actorId: viewer._id,
      message: `moved “${task.title}” to ${status}`,
    });
    return null;
  },
});

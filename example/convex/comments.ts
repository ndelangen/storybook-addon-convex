import { ConvexError, v } from 'convex/values';
import { mutation, query } from './_generated/server';
import { ANY_MEMBER, requireMember } from './lib';

export const list = query({
  args: { taskId: v.id('tasks') },
  handler: async (ctx, { taskId }) => {
    const task = await ctx.db.get('tasks', taskId);
    if (!task) {
      return null;
    }
    await requireMember(ctx, task.projectId, ANY_MEMBER);
    const comments = await ctx.db
      .query('comments')
      .withIndex('by_task', (q) => q.eq('taskId', taskId))
      .take(50);
    return {
      task: { _id: task._id, title: task.title, status: task.status },
      comments: await Promise.all(
        comments.map(async (comment) => {
          const author = await ctx.db.get('users', comment.authorId);
          return {
            _id: comment._id,
            _creationTime: comment._creationTime,
            body: comment.body,
            author: author ? { name: author.name, color: author.color } : { name: 'Former member', color: '#888' },
          };
        })
      ),
    };
  },
});

/** Any member may comment, viewers included. */
export const add = mutation({
  args: { taskId: v.id('tasks'), body: v.string() },
  returns: v.id('comments'),
  handler: async (ctx, { taskId, body }) => {
    const task = await ctx.db.get('tasks', taskId);
    if (!task) {
      throw new ConvexError({ code: 'not_found', message: 'That task is gone.' });
    }
    const { viewer } = await requireMember(ctx, task.projectId, ANY_MEMBER);
    if (!body.trim()) {
      throw new ConvexError({ code: 'invalid', message: 'Write something first.' });
    }
    const commentId = await ctx.db.insert('comments', { taskId, authorId: viewer._id, body: body.trim() });
    await ctx.db.patch('tasks', taskId, { commentCount: task.commentCount + 1 });
    return commentId;
  },
});

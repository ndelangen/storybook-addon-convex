// Every public mutation writes through the triggers, so derived data (comment counts, the task
// counts aggregate) stays in step with the rows. Storybook seeds go through the same triggers.
import { TableAggregate } from '@convex-dev/aggregate';
import { customCtx, customMutation } from 'convex-helpers/server/customFunctions';
import { Triggers } from 'convex-helpers/server/triggers';

import { components } from './_generated/api';
import type { DataModel, Doc, Id } from './_generated/dataModel';
import { mutation as rawMutation } from './_generated/server';

/** Tasks per project and status, kept by the `taskCounts` component. */
export const taskCounts = new TableAggregate<{
  Namespace: [Id<'projects'>, Doc<'tasks'>['status']];
  Key: null;
  DataModel: DataModel;
  TableName: 'tasks';
}>(components.taskCounts, {
  namespace: (task) => [task.projectId, task.status],
  sortKey: () => null,
});

export const triggers = new Triggers<DataModel>();

triggers.register('tasks', taskCounts.trigger());

/** A task's `commentCount` follows its comments. */
triggers.register('comments', async (ctx, change) => {
  const comment = change.newDoc ?? change.oldDoc;
  const delta = change.operation === 'insert' ? 1 : change.operation === 'delete' ? -1 : 0;
  if (delta === 0) {
    return;
  }
  const task = await ctx.db.get('tasks', comment.taskId);
  if (task) {
    await ctx.db.patch('tasks', task._id, { commentCount: task.commentCount + delta });
  }
});

export const mutation = customMutation(rawMutation, customCtx(triggers.wrapDB));

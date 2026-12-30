import { v } from 'convex/values';
import { query } from './_generated/server';
import { getViewer } from './lib';

export const viewer = query({
  args: {},
  returns: v.union(v.null(), v.object({ _id: v.id('users'), name: v.string(), color: v.string() })),
  handler: async (ctx) => {
    const viewer = await getViewer(ctx);
    return viewer && { _id: viewer._id, name: viewer.name, color: viewer.color };
  },
});

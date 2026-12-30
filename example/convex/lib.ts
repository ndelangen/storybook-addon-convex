import { ConvexError } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import type { QueryCtx } from './_generated/server';

/** The signed-in user. Their identity's `subject` is their `users` id, as with Convex Auth. */
export async function getViewer(ctx: QueryCtx): Promise<Doc<'users'> | null> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) {
    return null;
  }
  const userId = ctx.db.normalizeId('users', identity.subject);
  return userId ? await ctx.db.get('users', userId) : null;
}

export async function requireViewer(ctx: QueryCtx): Promise<Doc<'users'>> {
  const viewer = await getViewer(ctx);
  if (!viewer) {
    throw new ConvexError({ code: 'signed_out', message: 'Sign in to continue.' });
  }
  return viewer;
}

type Role = Doc<'members'>['role'];

/** The viewer's membership of a project, refusing anyone whose role is not in `roles`. */
export async function requireMember(ctx: QueryCtx, projectId: Id<'projects'>, roles: Role[]) {
  const viewer = await requireViewer(ctx);
  const membership = await ctx.db
    .query('members')
    .withIndex('by_project_and_user', (q) => q.eq('projectId', projectId).eq('userId', viewer._id))
    .unique();
  if (!membership || !roles.includes(membership.role)) {
    throw new ConvexError({ code: 'forbidden', message: 'You cannot do that in this project.' });
  }
  return { viewer, membership };
}

export const ANY_MEMBER: Role[] = ['owner', 'editor', 'viewer'];
export const EDITORS: Role[] = ['owner', 'editor'];

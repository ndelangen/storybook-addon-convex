import { v } from 'convex/values';
import { query } from './_generated/server';
import { ANY_MEMBER, getViewer, requireMember } from './lib';

const person = v.object({ _id: v.id('users'), name: v.string(), color: v.string() });

/** The projects the viewer belongs to, with their role in each. */
export const mine = query({
  args: {},
  returns: v.array(
    v.object({
      _id: v.id('projects'),
      name: v.string(),
      description: v.string(),
      role: v.union(v.literal('owner'), v.literal('editor'), v.literal('viewer')),
    })
  ),
  handler: async (ctx) => {
    const viewer = await getViewer(ctx);
    if (!viewer) {
      return [];
    }
    const memberships = await ctx.db
      .query('members')
      .withIndex('by_user', (q) => q.eq('userId', viewer._id))
      .take(50);
    const projects = await Promise.all(
      memberships.map(async (membership) => {
        const project = await ctx.db.get('projects', membership.projectId);
        return project && {
          _id: project._id,
          name: project.name,
          description: project.description,
          role: membership.role,
        };
      })
    );
    return projects.filter((project) => project !== null);
  },
});

/** One project with its members, for anyone in it. */
export const get = query({
  args: { projectId: v.id('projects') },
  returns: v.object({
    _id: v.id('projects'),
    name: v.string(),
    description: v.string(),
    role: v.union(v.literal('owner'), v.literal('editor'), v.literal('viewer')),
    members: v.array(person),
  }),
  handler: async (ctx, { projectId }) => {
    const { membership } = await requireMember(ctx, projectId, ANY_MEMBER);
    const project = await ctx.db.get('projects', projectId);
    if (!project) {
      throw new Error('Project not found');
    }
    const rows = await ctx.db
      .query('members')
      .withIndex('by_project', (q) => q.eq('projectId', projectId))
      .take(100);
    const members = await Promise.all(rows.map((row) => ctx.db.get('users', row.userId)));
    return {
      _id: project._id,
      name: project.name,
      description: project.description,
      role: membership.role,
      members: members
        .filter((user) => user !== null)
        .map((user) => ({ _id: user._id, name: user.name, color: user.color })),
    };
  },
});

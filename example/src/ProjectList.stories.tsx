import { convexAuthUser, ref } from 'storybook-addon-convex';
import { expect } from 'storybook/test';

import preview from '../.storybook/preview';
import { team, teamDatabase } from './fixtures';
import { ProjectList } from './ProjectList';

const meta = preview.meta({
  component: ProjectList,
  parameters: {
    convex: {
      database: teamDatabase(),
      identity: convexAuthUser(ref('ada'), { name: 'Ada Lovelace' }),
    },
  },
});

/** Ada owns one project and edits another. */
export const SignedIn = meta.story({
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('Apollo launch')).toBeVisible();
    await expect(canvas.getByText('Website refresh')).toBeVisible();
    await expect(canvas.getByText('owner')).toBeVisible();
  },
});

/** Margaret has an account but nobody has added her to a project. */
export const NoProjects = meta.story({
  parameters: { convex: { database: teamDatabase(), identity: convexAuthUser(ref('margaret')) } },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText(/not in any project yet/)).toBeVisible();
  },
});

/** Signed out: `getAuthUserId(ctx)` returns null. */
export const SignedOut = meta.story({
  parameters: { convex: { database: teamDatabase(), identity: null } },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('Sign in to see your projects.')).toBeVisible();
  },
});

/** The same component against an empty database, with only the viewer's own row. */
export const BrandNewAccount = meta.story({
  parameters: {
    convex: {
      database: teamDatabase({ users: team.users!.filter((user) => user.$key === 'ada'), projects: [], members: [], tasks: [], comments: [], activity: [] }),
      identity: convexAuthUser(ref('ada')),
    },
  },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText(/not in any project yet/)).toBeVisible();
  },
});

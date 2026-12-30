import type { Meta, StoryObj } from '@storybook/react-vite';
import { ref } from 'storybook-addon-convex';
import type { ConvexParameters } from 'storybook-addon-convex';
import { expect } from 'storybook/test';

import { team, teamDatabase } from './fixtures';
import { ProjectList } from './ProjectList';

const meta = {
  component: ProjectList,
  parameters: {
    convex: {
      database: teamDatabase(),
      identity: { subject: ref('ada'), name: 'Ada Lovelace' },
    } satisfies ConvexParameters,
  },
} satisfies Meta<typeof ProjectList>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Ada owns one project and edits another. */
export const SignedIn: Story = {
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('Apollo launch')).toBeVisible();
    await expect(canvas.getByText('Website refresh')).toBeVisible();
    await expect(canvas.getByText('owner')).toBeVisible();
  },
};

/** Margaret has an account but nobody has added her to a project. */
export const NoProjects: Story = {
  parameters: { convex: { database: teamDatabase(), identity: { subject: ref('margaret') } } },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText(/not in any project yet/)).toBeVisible();
  },
};

/** No identity: `ctx.auth.getUserIdentity()` returns null. */
export const SignedOut: Story = {
  parameters: { convex: { database: teamDatabase(), identity: null } },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('Sign in to see your projects.')).toBeVisible();
  },
};

/** The same component against an empty database, with only the viewer's own row. */
export const BrandNewAccount: Story = {
  parameters: {
    convex: {
      database: teamDatabase({ users: team.users!.filter((user) => user.$key === 'ada'), projects: [], members: [], tasks: [], comments: [], activity: [] }),
      identity: { subject: ref('ada') },
    },
  },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText(/not in any project yet/)).toBeVisible();
  },
};

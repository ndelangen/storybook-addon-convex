import type { Meta, StoryObj } from '@storybook/react-vite';
import { ref, storyConvex } from 'storybook-addon-convex';
import type { ConvexParameters } from 'storybook-addon-convex';
import { expect, waitFor, within } from 'storybook/test';

import { api } from '../convex/_generated/api';
import type { Id } from '../convex/_generated/dataModel';
import { teamDatabase } from './fixtures';
import { ProjectBoard } from './ProjectBoard';

const meta = {
  component: ProjectBoard,
  parameters: {
    layout: 'fullscreen',
    convex: {
      database: teamDatabase(),
      identity: { subject: ref('ada'), name: 'Ada Lovelace' },
    } satisfies ConvexParameters,
  },
  // `ref('apollo')` becomes the id the seeded project got.
  args: { projectId: ref('apollo') as unknown as Id<'projects'> },
  decorators: [(Story) => <div style={{ padding: 16 }}><Story /></div>],
} satisfies Meta<typeof ProjectBoard>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The owner's view: three columns, five tasks a page, and the activity feed. */
export const Owner: Story = {
  play: async ({ canvas, userEvent }) => {
    const todo = within(await canvas.findByRole('region', { name: 'To do' }));
    await expect(await todo.findAllByRole('article')).toHaveLength(5);
    await userEvent.click(todo.getByRole('button', { name: 'Load more' }));
    await waitFor(() => expect(todo.getAllByRole('article')).toHaveLength(7));
    await expect(todo.queryByRole('button', { name: 'Load more' })).toBeNull();
  },
};

/** Adding a task runs the real mutation; the activity entry arrives from the scheduled function it queues. */
export const AddTask: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(await canvas.findByLabelText('New task'), 'Fuel the rocket');
    await userEvent.click(canvas.getByRole('button', { name: 'Add' }));
    const todo = within(canvas.getByRole('region', { name: 'To do' }));
    await expect(await todo.findByRole('article', { name: 'Fuel the rocket' })).toBeVisible();
    const activity = within(canvas.getByRole('complementary', { name: 'Activity' }));
    await expect(await activity.findByText('added “Fuel the rocket”')).toBeVisible();
  },
};

/** The server refuses an empty title, and the form shows its message. */
export const RejectsEmptyTitle: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'Add' }));
    await expect(await canvas.findByRole('alert')).toHaveTextContent('A title needs 1 to 120 characters.');
  },
};

/** Changing a task's status moves it to the other column on every open query. */
export const MoveTask: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.selectOptions(await canvas.findByLabelText('Status of Test the guidance computer'), 'done');
    const done = within(canvas.getByRole('region', { name: 'Done' }));
    await expect(await done.findByRole('article', { name: 'Test the guidance computer' })).toBeVisible();
  },
};

/** A write made from outside the page, as another user, shows up live. */
export const LiveUpdateFromAnotherUser: Story = {
  play: async ({ canvas, loaded }) => {
    const convex = storyConvex({ loaded });
    await canvas.findByRole('region', { name: 'Doing' });
    await convex.mutation(
      api.tasks.create,
      { projectId: convex.id<'projects'>('apollo'), title: 'Grace’s new task' },
      { identity: { subject: ref('grace') } }
    );
    await expect(await canvas.findByRole('article', { name: 'Grace’s new task' })).toBeVisible();
    await convex.finishScheduledFunctions();
    await expect(await canvas.findByText('added “Grace’s new task”')).toBeVisible();
  },
};

/** Linus can look but not change anything. */
export const Viewer: Story = {
  parameters: { convex: { database: teamDatabase(), identity: { subject: ref('linus') } } },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('Read only')).toBeVisible();
    await expect(canvas.queryByLabelText('New task')).toBeNull();
    await expect(canvas.queryByRole('combobox')).toBeNull();
  },
};

/** Margaret is not in the project, so the query refuses and the board says why. */
export const Outsider: Story = {
  parameters: { convex: { database: teamDatabase(), identity: { subject: ref('margaret') } } },
  play: async ({ canvas }) => {
    await expect(await canvas.findByRole('alert')).toHaveTextContent('You cannot do that in this project.');
  },
};

/** A project with no tasks yet. */
export const Empty: Story = {
  parameters: { convex: { database: teamDatabase({ tasks: [], comments: [], activity: [] }), identity: { subject: ref('ada') } } },
  play: async ({ canvas }) => {
    await waitFor(() => expect(canvas.getAllByText('Nothing here.')).toHaveLength(3));
    await expect(await canvas.findByText('No activity yet.')).toBeVisible();
  },
};

/** Search runs on the schema's search index. */
export const Search: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(await canvas.findByLabelText('Search tasks'), 'launch');
    const results = within(await canvas.findByRole('list', { name: 'Search results' }));
    await expect(await results.findByText(/Write the launch checklist/)).toBeVisible();
    await expect(results.getByText(/Update the launch timeline/)).toBeVisible();
    // The other project's "launch" task stays out.
    await expect(results.queryByText(/launch blog post/)).toBeNull();
  },
};

/** Comments open under the board; a new one shows at once through an optimistic update. */
export const Comments: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'Comments on Test the guidance computer' }));
    const thread = within(await canvas.findByRole('region', { name: 'Comments on Test the guidance computer' }));
    await expect(await thread.findByText('The rope memory arrived this morning.')).toBeVisible();
    await userEvent.type(await thread.findByLabelText('Comment'), 'Test passed.');
    await userEvent.click(thread.getByRole('button', { name: 'Send' }));
    // First the optimistic copy, then the server's row replaces it.
    await waitFor(() => expect(thread.getByText('Test passed.').closest('.comment')).not.toHaveClass('pending'));
    await expect(await canvas.findByRole('button', { name: 'Comments on Test the guidance computer' })).toHaveTextContent('3');
  },
};

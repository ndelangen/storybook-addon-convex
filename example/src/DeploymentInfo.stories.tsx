// Stories for the addon's per-story settings: environment, clock, query modes, resets, HTTP
// actions and the sandbox the backend runs in.
import { convexAuthUser, ref, refText, storyConvex, useStoryConvex } from 'storybook-addon-convex';
import type { SeedDocument } from 'storybook-addon-convex';
import { expect, waitFor } from 'storybook/test';

import preview from '../.storybook/preview';
import { api } from '../convex/_generated/api';
import { teamDatabase } from './fixtures';
import { DeploymentInfo } from './DeploymentInfo';

const meta = preview.meta({
  component: DeploymentInfo,
  parameters: {
    convex: { database: teamDatabase(), now: '2026-01-01T12:00:00.000Z' },
  },
});

/** The backend's `env` names the deployment, and `Date.now()` is the story's `now`. */
export const Live = meta.story({
  play: async ({ canvas }) => {
    await expect(await canvas.findByRole('heading', { name: 'Task board' })).toBeVisible();
    await expect(canvas.getAllByText(/UTC$/).map((element) => element.textContent)).toEqual(['12:00 UTC', '12:00 UTC']);
    await expect(canvas.getByText('12', { selector: 'dd' })).toBeVisible();
  },
});

/** A story's `env` adds to the backend's. */
export const StoryEnvironment = meta.story({
  parameters: { convex: { database: teamDatabase(), env: { APP_NAME: 'Launch control' } } },
  play: async ({ canvas }) => {
    await expect(await canvas.findByRole('heading', { name: 'Launch control' })).toBeVisible();
  },
});

/** `elapsed` opens the story an hour after the rows were written: they keep their creation time. */
export const AnHourLater = meta.story({
  parameters: { convex: { database: teamDatabase(), now: '2026-01-01T12:00:00.000Z', elapsed: 60 * 60 * 1000 } },
  play: async ({ canvas }) => {
    const times = await canvas.findAllByText(/UTC$/);
    await expect(times.map((element) => element.textContent)).toEqual(['13:00 UTC', '12:00 UTC']);
  },
});

/** The `loading` query mode never answers, so the page shows its loading state for as long as you look. */
export const Loading = meta.story({
  parameters: { convex: { database: teamDatabase(), queryMode: 'loading' } },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('Loading…')).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 500));
    await expect(canvas.getByText('Loading…')).toBeVisible();
  },
});

/** A query mode can also change answers: this one counts a task the database doesn't have. */
export const ChangedAnswer = meta.story({
  parameters: { convex: { database: teamDatabase(), queryMode: 'oneMoreTask' } },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('13', { selector: 'dd' })).toBeVisible();
  },
});

/** `inert: true` gives the page a Convex client with no database: queries load forever and writes fail. */
export const NoDatabase = meta.story({
  parameters: { convex: { inert: true } },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('Loading…')).toBeVisible();
  },
});

/** A play function can change the data and put the story's rows back, while the page stays open. */
export const ResetInPlace = meta.story({
  play: async (context) => {
    const { canvas } = context;
    const convex = storyConvex(context);
    await expect(await canvas.findByText('12', { selector: 'dd' })).toBeVisible();
    await convex.mutation(api.tasks.create, { projectId: convex.id<'projects'>('apollo'), title: 'Fuel the rocket' }, { identity: convexAuthUser(ref('ada')) });
    await expect(await canvas.findByText('13', { selector: 'dd' })).toBeVisible();
    await convex.reset();
    await expect(await canvas.findByText('12', { selector: 'dd' })).toBeVisible();
    await convex.reset(teamDatabase({ tasks: [], comments: [] }));
    await expect(await canvas.findByText('0', { selector: 'dd' })).toBeVisible();
  },
});

/** `fetch` calls an HTTP action from `convex/http.ts`. */
export const HttpAction = meta.story({
  play: async (context) => {
    const response = await storyConvex(context).fetch('/health');
    await expect(response.status).toBe(200);
    await expect(await response.json()).toEqual({ ok: true, app: 'Task board' });
    await expect((await storyConvex(context).fetch('/missing')).status).toBe(404);
  },
});

/** The backend can't reach the internet, so a story never depends on it (or calls a real service). */
export const NoInternet = meta.story({
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'Reach out' }));
    await expect(await canvas.findByRole('status')).toHaveTextContent(/cannot reach the network/);
  },
});

/** `$patch` writes once every row exists, so rows can point at each other; `refText` puts an id inside text. */
const adaJoined: SeedDocument[] = [
  ...teamDatabase().documents,
  { table: 'activity', key: 'joined', value: { projectId: ref('apollo'), actorId: ref('ada'), message: refText('ada', 'user __seed_ref__ joined') } },
  { table: 'users', key: 'ada', patch: { name: 'Ada, Countess of Lovelace' } },
];

export const PatchesAndText = meta.story({
  parameters: { convex: { database: { documents: adaJoined } } },
  play: async (context) => {
    const convex = storyConvex(context);
    const tables = await convex.tables();
    await expect(tables.users!.find((user) => user._id === convex.id('ada'))!.name).toBe('Ada, Countess of Lovelace');
    await expect(tables.activity!.find((entry) => entry._id === convex.id('joined'))!.message).toBe(`user ${convex.id('ada')} joined`);
  },
});

/** A toolbar a decorator adds to the story: `useStoryConvex()` reaches the story's backend from React. */
function ResetToolbar() {
  const convex = useStoryConvex();
  return (
    <button type="button" onClick={() => void convex.reset()}>
      Reset data
    </button>
  );
}

export const ResetFromDecorator = meta.story({
  decorators: [
    (Story) => (
      <>
        <ResetToolbar />
        <Story />
      </>
    ),
  ],
  play: async (context) => {
    const { canvas, userEvent } = context;
    const convex = storyConvex(context);
    await expect(await canvas.findByText('12', { selector: 'dd' })).toBeVisible();
    await convex.mutation(api.tasks.create, { projectId: convex.id<'projects'>('apollo'), title: 'Fuel the rocket' }, { identity: convexAuthUser(ref('ada')) });
    await expect(await canvas.findByText('13', { selector: 'dd' })).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: 'Reset data' }));
    await expect(await canvas.findByText('12', { selector: 'dd' })).toBeVisible();
  },
});

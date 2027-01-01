# storybook-addon-convex (prototype)

Run your **real Convex backend in memory inside Storybook**. Each story gets its own database,
seeded from typed rows, and your components talk to it through the real `convex/react` hooks:
`useQuery`, `usePaginatedQuery`, `useMutation`, optimistic updates and all. Queries are live, so a
mutation in one component updates every other one, and scheduled functions run.

No mocks of your functions, and no deployment: your `convex/` folder runs on
[`convex-test`](https://docs.convex.dev/testing/convex-test) in a Web Worker.

![The example board after the "Add task" story ran](docs/add-task.png)

> Status: an early release, on npm as `storybook-addon-convex`.

## Try it

```sh
npm install
npm run storybook   # opens http://localhost:6006
npm test            # runs every story and its play function in headless Chromium
```

`npm test` needs Playwright's Chromium once: `npx playwright install chromium`.

## The example

`example/` is a small team task board: users, projects with owner, editor and viewer roles,
tasks with a status, comments, and an activity feed filled by a scheduled function. It signs in
with [Convex Auth](https://labs.convex.dev/auth), keeps comment counts with
[triggers](https://stack.convex.dev/triggers), and counts each column's tasks with the
[aggregate component](https://www.convex.dev/components/aggregate). Its stories show what the addon can do:

| Story | What it shows |
| --- | --- |
| ProjectList / Signed In, No Projects, Signed Out | A Convex Auth user per story, through `getAuthUserId(ctx)` |
| ProjectBoard / Owner | `usePaginatedQuery` with **Load more**; column counts from the aggregate component |
| ProjectBoard / Add Task | A real mutation, then the scheduled function's activity entry arriving; the trigger updates the count |
| ProjectBoard / Rejects Empty Title | A `ConvexError` from the server reaching the form |
| ProjectBoard / Move Task | One write updating several live queries |
| ProjectBoard / Live Update From Another User | A play function writing as a different user; the page updates live |
| ProjectBoard / Viewer, Outsider | Access rules in the real functions |
| ProjectBoard / Search | The schema's search index |
| ProjectBoard / Comments | An optimistic update, replaced by the server's row; a trigger keeps the task's comment count |
| DeploymentInfo / Live, Story Environment | `process.env` from the backend's `env`, and a story's own `env` on top |
| DeploymentInfo / An Hour Later | `elapsed`: rows written at `now`, the story opening an hour later |
| DeploymentInfo / Loading, Changed Answer | Query modes: a query that never answers, and one whose answer a story changes |
| DeploymentInfo / No Database | `inert: true`: a component that needs Convex, in a story without a database |
| DeploymentInfo / Reset In Place, Reset From Decorator | Resetting the database while the page stays open, from a play function or from React with `useStoryConvex()` |
| DeploymentInfo / Http Action | `fetch` calling a route of `convex/http.ts` |
| DeploymentInfo / No Internet | Functions can't reach the network |
| DeploymentInfo / Patches And Text | Seed patches and `refText` |

## How to use it in your project

**1. Register the addon** in `.storybook/main.ts`:

```ts
addons: [
  { name: 'storybook-addon-convex', options: { backend: '.storybook/convex.backend.ts' } },
],
```

With CSF Factories (CSF 4), also list the addon in `.storybook/preview.tsx`, which types the
`convex` parameter. A CSF Factories preview takes its addons' annotations from this list, not the preset:

```tsx
import { definePreview } from '@storybook/react-vite';
import { convexAddon } from 'storybook-addon-convex';

export default definePreview({ addons: [convexAddon()] });
```

The preset in `main.ts` is still needed: it sets up the worker's build. The example uses CSF Factories;
CSF 3 stories (`Meta` and `StoryObj`) work with the preset alone.

**2. Describe your backend** in `.storybook/convex.backend.ts`. This file runs inside the worker:

```ts
import { defineStorybookBackend } from 'storybook-addon-convex/backend';
import schema from '../convex/schema';

export default defineStorybookBackend({
  schema,
  modules: import.meta.glob(['../convex/**/*.ts', '!../convex/**/*.test.ts']),
  // components: (t) => aggregate.register(t, 'leaderboard'),
  // env: { SITE_URL: 'https://example.com' },
  // wrapSeedDb: triggers.wrapDB,
  // insertSeedRow: async (ctx, row) => ...,
  // queryModes: { loading: () => NEVER_ANSWER },
});
```

See [Components, triggers and Convex Auth](#components-triggers-and-convex-auth) and
[Per-story settings](#per-story-settings) for those options.

**3. Give stories a database and a viewer** with `parameters.convex`:

```tsx
import { ref, seed, storyConvex } from 'storybook-addon-convex';
import type { DataModel } from '../convex/_generated/dataModel';

export const SignedIn = meta.story({
  args: { projectId: ref('apollo') },            // becomes the seeded project's id
  parameters: {
    convex: {
      database: seed<DataModel>({
        users: [{ $key: 'ada', name: 'Ada', email: 'ada@example.com', color: '#8250df' }],
        projects: [{ $key: 'apollo', name: 'Apollo', description: '', ownerId: ref('ada') }],
      }),
      identity: { subject: ref('ada'), name: 'Ada' },   // or null for signed out
      now: '2026-01-01T12:00:00Z',                     // Date.now() inside your functions
    },
  },
  play: async ({ loaded }) => {
    const convex = storyConvex({ loaded });
    await convex.mutation(api.tasks.create, { projectId: convex.id('apollo'), title: 'Hi' });
    await convex.finishScheduledFunctions();
  },
});
```

Rows are typed from your schema. A row with `$key` can be pointed at with `ref('key')` from any
other row, the story's identity or its args; the addon inserts rows in an order that works.

Your app keeps using the normal hooks. The addon wraps each story in a `ConvexProviderWithAuth`
whose `ConvexReactClient` is real; only its WebSocket is replaced. So `useConvexAuth()` reports the
story's viewer, and `<Authenticated>` / `<Unauthenticated>` render as they would in the app.

## Components, triggers and Convex Auth

The example uses all three; see [`example/.storybook/convex.backend.ts`](example/.storybook/convex.backend.ts).

**Components.** Register each component your `convex.config.ts` uses, under the same name, with the
test helper the component ships:

```ts
import { register as registerAggregate } from '@convex-dev/aggregate/test';
import { registerCore } from '@convex-dev/auth/test';

export default defineStorybookBackend({
  schema,
  modules: import.meta.glob(['../convex/**/*.ts', '!../convex/**/*.test.ts']),
  components: (t) => {
    registerCore(t, 'auth');
    registerAggregate(t, 'taskCounts');
  },
});
```

These helpers ship as TypeScript with `import.meta.glob`, so the addon keeps your `@convex-dev/*` and
`convex-helpers` dependencies out of Vite's prebundling, and loads the components' own test files
as empty modules.

**Triggers.** Pass `wrapSeedDb: triggers.wrapDB` (from `convex-helpers/server/triggers`), and seeded
rows go through the same triggers as your mutations. Derived data, like the aggregate's counts or
a denormalized `commentCount`, then starts out right without seeding it by hand.

**Convex Auth.** Give a story a signed-in user with `convexAuthUser`:

```ts
import { convexAuthUser, ref } from 'storybook-addon-convex';

parameters: { convex: { identity: convexAuthUser(ref('ada'), { name: 'Ada' }) } }
```

The worker opens a real session for that user in the Convex Auth component, so `getAuthUserId(ctx)`
works in your functions as it does after a real sign-in. Use `identity: null` for a signed-out story. If
your app uses another auth provider, pass an identity directly:
`{ subject: ref('ada'), name: 'Ada' }`. The worker sets `CONVEX_CLOUD_URL` and `CONVEX_SITE_URL` to
local addresses; a story's `env` can override them.

## Per-story settings

Everything in `parameters.convex`, and what a play function can do with the backend:

| Setting | What it does |
| --- | --- |
| `database` | The story's rows, from `seed()` or as a list of documents |
| `identity` | The viewer: `convexAuthUser(ref('ada'))`, `{ subject, name, ... }`, or `null` for signed out |
| `now` | `Date.now()` when the rows are written (default `2026-01-01T12:00:00Z`) |
| `elapsed` | Milliseconds between writing the rows and opening the story, for data that has aged |
| `env` | `process.env` additions, on top of the backend's `env` |
| `queryMode` | One of the backend's `queryModes` |
| `inert` | No database at all: queries stay loading and writes fail with a clear message |
| `disable` | No Convex for this story |

`parameters.convex` can also be a function of the story context, which returns these settings. Use
it to map an older story format of your own onto the addon's.

**Seeding.** `ref('key')` stands for the id of the row with that `$key`, and `refText('key', 'user
__seed_ref__')` for a text with that id in it. A row's `$patch` is written once every row exists, so
two rows can point at each other. A database given as documents can also hold a patch on its own:
`{ table, key, patch }` changes a row that is already there. If your app always writes a table's rows
through a helper, `insertSeedRow(ctx, row)` in the backend can insert them the same way, and name the
related rows it made (`{ id, keys: { 'house:family': familyId } }`) for other rows and patches to use.

**Query modes.** A backend's `queryModes` decide how the page hears its queries. Each gets the query's
path, args and viewer, and returns `request.run()` to answer as usual, another value to stand in, or
`NEVER_ANSWER` to keep it loading. Use them for loading states, or for a state the data rarely holds
still in.

**In a play function**, `storyConvex(context)` returns the story's backend:

- `query`, `mutation`, `action`: call a function as the viewer, or as `{ identity }`.
- `reset(database?)`: put the story's rows back, or others, while the page stays open.
- `fetch(path, init)`: call an HTTP action from `convex/http.ts`.
- `finishScheduledFunctions()`, `tables()`, `id(key)`, `resolveArgs(args)`, `.client`.

From React inside the story (a decorator, say), `useStoryConvex()` returns the same object.

## How it works

```
Story component ── real convex/react hooks
      │
ConvexReactClient (unchanged, from convex/react)
      │  webSocketConstructor: StoryWebSocket
      ▼
Web Worker, one per story
  sync-protocol server  ── answers ModifyQuerySet, Mutation, Action, Authenticate
      │                     re-runs subscribed queries after every write
  convex-test           ── your schema, functions and components, in memory
```

- **The seam.** `ConvexReactClient` takes a `webSocketConstructor` option. The addon passes a
  fake socket that forwards Convex's sync protocol to the worker. Because the client is the real
  one, everything built on it works: pagination, optimistic updates, auth state, `useConvex()`.
- **The server.** `packages/storybook-addon-convex/src/convexStory.worker.ts` keeps each connection's query
  set, runs queries through `convex-test`, and after every mutation, action or scheduled function
  sends one `Transition` with the results that changed. Paginated queries get their end cursor
  pinned after the first read, as the real server's journal does, so pages stay gapless.
- **Identity.** The story's identity is sent as an unsigned JWT through `ConvexProviderWithAuth`;
  the worker reads it and calls `convex-test`'s `withIdentity`. A `convexAuthUser` identity first
  gets a real session from the Convex Auth component, whose id becomes the subject.
- **Workers.** Workers are pooled: when a story ends, its worker goes back to the pool, and the next
  story resets it (a fresh `convex-test` world, then its own seed). The example's stories share two.
- **Async context.** `convex-test` relies on Node's `AsyncLocalStorage`, which browsers don't have.
  The addon maps it onto Zone.js and lowers every `async` function that runs in the worker
  (your `convex/` folder, `convex`, `convex-test`, `convex-helpers`, `@convex-dev/*`) so Zone.js can
  follow it. Add packages your functions import with the `lowerPackages` option, and folders outside
  `convex/` with `lowerPaths`. `workerPlugins` adds Vite plugins to the worker's build.
- **Publishing.** A built Storybook has the worker as `assets/convexStory.worker-<hash>.js`, so a host
  can give it a strict Content-Security-Policy of its own, such as
  `default-src 'none'; connect-src 'none'; script-src 'self'; worker-src 'none'`.
- **Determinism.** Each worker has a fixed clock (`now`) and no network: `fetch` rejects, and functions
  can't start workers of their own.

## Known gaps

- Only Vite builders (Storybook 11, Vite 8) and React.
- HTTP actions only through `storyConvex(context).fetch`, not from the page's own `fetch`. No file storage URLs, no Node-runtime (`"use node"`) actions, no crons.
- Text search matches but is not ranked by relevance (a `convex-test` limit).
- `convex/_generated` in the example is written by hand, because `npx convex codegen` needs a
  deployment. Run `npx convex dev` against your own project to regenerate it.

## License

[Apache-2.0](LICENSE). The backend runs on [convex-test](https://github.com/get-convex/convex-test), also Apache-2.0.

## Releasing

Bump `version` in `packages/storybook-addon-convex/package.json`, commit, then tag and push:

```sh
git tag v0.1.0 && git push origin v0.1.0
```

The Release workflow runs the checks and publishes to npm with provenance through npm trusted publishing, so no npm token is stored anywhere. A version with a pre-release part (such as `0.2.0-beta.1`) is published under the `next` tag.

import { ConvexProviderWithAuth } from 'convex/react';
import type { DecoratorFunction, LoaderFunction, StoryContext } from 'storybook/internal/types';

import { StoryBackend } from './client';
import type { StoryBackendOptions } from './client';

export type ConvexParameters = StoryBackendOptions & {
  /** Set to `false` to render a story without a backend, inside a Convex-parameterised file. */
  disable?: boolean;
};

function options(context: Pick<StoryContext, 'parameters'>): ConvexParameters | undefined {
  const convex = context.parameters.convex as ConvexParameters | undefined;
  return convex && !convex.disable ? convex : undefined;
}

/** Starts the story's worker and seeds it before the story renders. */
const startBackend: LoaderFunction = async (context) => {
  const convex = options(context);
  if (!convex) {
    return {};
  }
  return { convex: await StoryBackend.start(convex, context.abortSignal) };
};

export const loaders = [startBackend];

/** Stops the worker when the story goes away. */
export const beforeEach = (context: StoryContext) => {
  const backend = context.loaded?.convex as StoryBackend | undefined;
  return () => backend?.dispose();
};

const withConvex: DecoratorFunction = (Story, context) => {
  const backend = context.loaded?.convex as StoryBackend | undefined;
  if (!backend) {
    return Story();
  }
  return (
    <ConvexProviderWithAuth client={backend.client} useAuth={backend.useAuth}>
      {Story({ args: backend.resolveArgs(context.args) }) as any}
    </ConvexProviderWithAuth>
  );
};

export const decorators = [withConvex];

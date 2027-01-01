import { ConvexProviderWithAuth } from 'convex/react';
import type { ConvexReactClient } from 'convex/react';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { DecoratorFunction, LoaderFunction, StoryContext } from 'storybook/internal/types';

import { inertClient, StoryBackend, useInertAuth } from './client';
import type { StoryBackendOptions } from './client';
import { StoryConvexContext } from './context';

export type ConvexStoryOptions = StoryBackendOptions & {
  /** Set to `false` to render a story without a backend, inside a Convex-parameterised file. */
  disable?: boolean;
  /**
   * No database: the story's client is signed in, hears no answer to any query, and has every
   * mutation and action refused. For loading states, and for components that only need a provider.
   */
  inert?: boolean;
};

/**
 * The `convex` parameter: the story's options, or a function that works them out from the story's
 * context (set once in the preview, say, to read a project's own parameters).
 */
export type ConvexParameters =
  | ConvexStoryOptions
  | ((context: Pick<StoryContext, 'parameters' | 'args' | 'id' | 'title' | 'name'>) => ConvexStoryOptions | undefined);

function options(context: Pick<StoryContext, 'parameters' | 'args' | 'id' | 'title' | 'name'>): ConvexStoryOptions | undefined {
  const parameter = context.parameters.convex as ConvexParameters | undefined;
  const convex = typeof parameter === 'function' ? parameter(context) : parameter;
  return convex && convex.disable !== true ? convex : undefined;
}

/** Starts the story's worker and seeds it before the story renders. */
const startBackend: LoaderFunction = async (context) => {
  const convex = options(context);
  if (!convex || convex.inert) {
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

const pendingClose = new WeakMap<ConvexReactClient, ReturnType<typeof setTimeout>>();

function InertConvexProvider({ children }: { children: ReactNode }) {
  const [client] = useState(inertClient);
  // Closed once the story has really gone: a remount straight after an unmount (React's strict mode) keeps it.
  useEffect(() => {
    clearTimeout(pendingClose.get(client));
    return () => {
      pendingClose.set(
        client,
        setTimeout(() => void client.close(), 0)
      );
    };
  }, [client]);
  return (
    <ConvexProviderWithAuth client={client} useAuth={useInertAuth}>
      {children}
    </ConvexProviderWithAuth>
  );
}

const withConvex: DecoratorFunction = (Story, context) => {
  const backend = context.loaded?.convex as StoryBackend | undefined;
  if (!backend) {
    return options(context)?.inert ? <InertConvexProvider>{Story() as ReactNode}</InertConvexProvider> : Story();
  }
  return (
    <StoryConvexContext.Provider value={backend}>
      <ConvexProviderWithAuth client={backend.client} useAuth={backend.useAuth}>
        {Story({ args: backend.resolveArgs(context.args) }) as ReactNode}
      </ConvexProviderWithAuth>
    </StoryConvexContext.Provider>
  );
};

export const decorators = [withConvex];

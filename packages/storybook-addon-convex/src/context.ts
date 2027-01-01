import { createContext, useContext } from 'react';

import type { StoryBackend } from './client';

/** @internal The story's backend, for components inside the story. */
export const StoryConvexContext = createContext<StoryBackend | null>(null);

/**
 * The story's backend, from a component or decorator inside the story: call functions as the
 * story's viewer (or anyone), reset the database, or reach the page's `ConvexReactClient` as `.client`.
 */
export function useStoryConvex(): StoryBackend {
  const backend = useContext(StoryConvexContext);
  if (!backend) {
    throw new Error('This story has no Convex backend. Give it `parameters.convex` with a database.');
  }
  return backend;
}

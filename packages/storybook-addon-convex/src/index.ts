export { StoryBackend, storyToken, DEFAULT_STORY_NOW, clearWorkerPool, inertClient } from './client';
export type { CallOptions, StoryBackendOptions } from './client';
export type { ConvexParameters, ConvexStoryOptions } from './preview';
export type { ConvexAuthSubject, StoryIdentity, StorySubject } from './messages';
export { ref, refText, seed, SEED_REF_TOKEN } from './seed';
export { convexAuthUser } from './convexAuth';
export type { ConvexStoryDatabase, SeedDocument, SeedRef, SeedRow, SeedTables } from './seed';
export { useStoryConvex } from './context';

import type { StoryBackend } from './client';

/** The story's backend, inside a play function: `const convex = storyConvex(context)`. */
export function storyConvex(context: { loaded: Record<string, unknown> }): StoryBackend {
  const backend = context.loaded.convex as StoryBackend | undefined;
  if (!backend) {
    throw new Error('This story has no Convex backend. Give it `parameters.convex` with a database.');
  }
  return backend;
}
export { default as convexAddon } from './addon';
export type { ConvexTypes } from './addon';

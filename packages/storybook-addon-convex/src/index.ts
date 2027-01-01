export { StoryBackend, storyToken, DEFAULT_STORY_NOW } from './client';
export type { CallOptions, StoryBackendOptions } from './client';
export type { ConvexParameters } from './preview';
export type { StoryIdentity } from './messages';
export { ref, seed } from './seed';
export type { ConvexStoryDatabase, SeedRef, SeedTables } from './seed';

import type { StoryBackend } from './client';

/** The story's backend, inside a play function: `const convex = storyConvex(context)`. */
export function storyConvex(context: { loaded: Record<string, unknown> }): StoryBackend {
  const backend = context.loaded.convex as StoryBackend | undefined;
  if (!backend) {
    throw new Error('This story has no Convex backend. Give it `parameters.convex`.');
  }
  return backend;
}
export { default as convexAddon } from './addon';
export type { ConvexTypes } from './addon';

import type { JSONValue } from 'convex/values';

/** The issuer of every story identity, on the page and in direct calls alike. */
export const STORY_ISSUER = 'https://storybook.invalid';

import type { SeedDocument, SeedRef } from './seed';

/**
 * A story's viewer, as the functions see it through `ctx.auth.getUserIdentity()`.
 * `subject` may be:
 * - a plain string;
 * - `ref('key')`, or `refText('key', …)`, for a seeded row's id;
 * - a list of those, joined, such as `[ref('ada'), '|', ref('adaSession')]`;
 * - for apps on Convex Auth, `{ $convexAuthUser: ref('key') }` (see `convexAuthUser`): a real session of that user.
 */
export type StoryIdentity = {
  subject: StorySubject;
  name?: string;
  email?: string;
  issuer?: string;
  [claim: string]: unknown;
};

export type StorySubject = string | SeedRef | Array<string | SeedRef> | ConvexAuthSubject;

/** Signs the story in through Convex Auth: a session of this user, in the app's `auth` component. */
export type ConvexAuthSubject = { $convexAuthUser: string | SeedRef };

export function isConvexAuthSubject(value: unknown): value is ConvexAuthSubject {
  return typeof value === 'object' && value !== null && '$convexAuthUser' in value;
}

export type CallKind = 'query' | 'mutation' | 'action';

export type ResetMessage = {
  documents: SeedDocument[];
  /** When the rows are written. */
  now: number;
  /** How long after the seeding the story opens. */
  elapsed: number;
  /** `process.env` additions for this story. */
  env: Record<string, string>;
};

export type FetchRequest = { path: string; method: string; headers: Array<[string, string]>; body: string | null };
export type FetchResponse = { status: number; statusText: string; headers: Array<[string, string]>; body: string };

export type PageToWorker =
  | ({ kind: 'reset'; id: number } & ResetMessage)
  | { kind: 'socket-open'; connection: number; queryMode?: string }
  | { kind: 'socket-send'; connection: number; data: string }
  | { kind: 'socket-close'; connection: number }
  | {
      kind: 'call';
      id: number;
      call: CallKind;
      name: string;
      args: JSONValue;
      identity: StoryIdentity | null;
    }
  | ({ kind: 'fetch'; id: number } & FetchRequest)
  | { kind: 'settle'; id: number }
  | { kind: 'tables'; id: number }
  | { kind: 'ping'; id: number };

export type WorkerToPage =
  | { kind: 'socket-message'; connection: number; data: string }
  | { kind: 'reply'; id: number; ok: true; result: JSONValue }
  | { kind: 'reply'; id: number; ok: false; error: string; errorData?: JSONValue };

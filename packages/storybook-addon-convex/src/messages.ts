import type { JSONValue } from 'convex/values';

import type { SeedDocument } from './seed';

/** A story's viewer, as the functions see it through `ctx.auth.getUserIdentity()`. */
export type StoryIdentity = {
  /**
   * A plain subject, `ref('key')` to use a seeded row's id, or, for apps on Convex Auth,
   * `{ $convexAuthUser: ref('key') }` (see `convexAuthUser`): the subject is then a real session of that user.
   */
  subject: string | { $seedRef: string } | ConvexAuthSubject;
  name?: string;
  email?: string;
  issuer?: string;
  [claim: string]: unknown;
};

/** Signs the story in through Convex Auth: a session of this user, in the app's `auth` component. */
export type ConvexAuthSubject = { $convexAuthUser: string | { $seedRef: string } };

export function isConvexAuthSubject(value: unknown): value is ConvexAuthSubject {
  return typeof value === 'object' && value !== null && '$convexAuthUser' in value;
}

export type CallKind = 'query' | 'mutation' | 'action';

export type PageToWorker =
  | { kind: 'reset'; id: number; documents: SeedDocument[]; now: number }
  | { kind: 'socket-open'; connection: number }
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
  | { kind: 'settle'; id: number }
  | { kind: 'tables'; id: number };

export type WorkerToPage =
  | { kind: 'socket-message'; connection: number; data: string }
  | { kind: 'reply'; id: number; ok: true; result: JSONValue }
  | { kind: 'reply'; id: number; ok: false; error: string; errorData?: JSONValue };

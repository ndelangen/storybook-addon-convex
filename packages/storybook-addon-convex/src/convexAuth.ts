import type { StoryIdentity } from './messages';
import type { SeedRef } from './seed';

/**
 * The story's viewer for an app on Convex Auth: signed in as this user, through a real session in
 * the app's `auth` component, so `getAuthUserId(ctx)` returns the user's id.
 *
 * ```ts
 * parameters: { convex: { database, identity: convexAuthUser(ref('ada')) } }
 * ```
 */
export function convexAuthUser(user: SeedRef | string, claims: Omit<StoryIdentity, 'subject'> = {}): StoryIdentity {
  return { ...claims, subject: { $convexAuthUser: user } };
}

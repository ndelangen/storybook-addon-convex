import { useQuery } from 'convex/react';

import { api } from '../convex/_generated/api';
import type { Id } from '../convex/_generated/dataModel';

/** Filled by a scheduled function after each change, so it shows scheduling working in a story. */
export function ActivityFeed({ projectId }: { projectId: Id<'projects'> }) {
  const activity = useQuery(api.activity.recent, { projectId });
  return (
    <aside className="panel" aria-label="Activity">
      <h3>Activity</h3>
      {activity === undefined ? (
        <span className="muted">Loading…</span>
      ) : activity.length === 0 ? (
        <span className="muted">No activity yet.</span>
      ) : (
        <ul className="feed">
          {activity.map((entry) => (
            <li key={entry._id}>
              <strong>{entry.actor}</strong> {entry.message}
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}

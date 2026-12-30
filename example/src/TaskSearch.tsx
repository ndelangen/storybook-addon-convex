import { useQuery } from 'convex/react';
import { useState } from 'react';

import { api } from '../convex/_generated/api';
import type { Id } from '../convex/_generated/dataModel';

/** Full-text search over task titles, through the schema's search index. */
export function TaskSearch({ projectId }: { projectId: Id<'projects'> }) {
  const [text, setText] = useState('');
  const results = useQuery(api.tasks.search, text.trim() ? { projectId, text } : 'skip');
  return (
    <div className="stack" style={{ maxWidth: 360 }}>
      <input type="search" aria-label="Search tasks" placeholder="Search tasks…" value={text} onChange={(event) => setText(event.target.value)} />
      {results && results.length === 0 && <span className="muted">No task matches “{text}”.</span>}
      {results && results.length > 0 && (
        <ul aria-label="Search results" className="feed">
          {results.map((task) => (
            <li key={task._id}>
              {task.title} <span className="badge">{task.status}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

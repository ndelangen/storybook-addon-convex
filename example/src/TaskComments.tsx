import { useMutation, useQuery } from 'convex/react';
import { useState } from 'react';

import { api } from '../convex/_generated/api';
import type { Id } from '../convex/_generated/dataModel';
import { Avatar } from './Avatar';

/** A task's comments. Adding one shows it at once with an optimistic update, then the server's copy replaces it. */
export function TaskComments({ taskId }: { taskId: Id<'tasks'> }) {
  const thread = useQuery(api.comments.list, { taskId });
  const viewer = useQuery(api.users.viewer);
  const add = useMutation(api.comments.add).withOptimisticUpdate((store, { taskId: id, body }) => {
    const current = store.getQuery(api.comments.list, { taskId: id });
    if (!current || !viewer) {
      return;
    }
    store.setQuery(api.comments.list, { taskId: id }, {
      ...current,
      comments: [
        ...current.comments,
        {
          _id: `pending-${current.comments.length}` as Id<'comments'>,
          _creationTime: Date.now(),
          body,
          author: { name: viewer.name, color: viewer.color },
        },
      ],
    });
  });
  const [body, setBody] = useState('');
  if (thread === undefined) {
    return <p className="muted">Loading…</p>;
  }
  if (thread === null) {
    return <p>This task was deleted.</p>;
  }
  return (
    <section className="panel stack" style={{ maxWidth: 420 }} aria-label={`Comments on ${thread.task.title}`}>
      <h3>{thread.task.title}</h3>
      {thread.comments.length === 0 && <span className="muted">No comments yet.</span>}
      {thread.comments.map((comment) => (
        <div key={comment._id} className={`comment row${comment._id.startsWith('pending-') ? ' pending' : ''}`}>
          <Avatar {...comment.author} />
          <span>{comment.body}</span>
        </div>
      ))}
      {viewer && (
        <form
          className="row"
          onSubmit={(event) => {
            event.preventDefault();
            void add({ taskId, body });
            setBody('');
          }}
        >
          <input aria-label="Comment" placeholder="Write a comment…" value={body} onChange={(event) => setBody(event.target.value)} />
          <button type="submit" className="primary" disabled={!body.trim()}>
            Send
          </button>
        </form>
      )}
    </section>
  );
}

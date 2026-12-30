import { useMutation } from 'convex/react';
import { ConvexError } from 'convex/values';
import { useState } from 'react';

import { api } from '../convex/_generated/api';
import type { Id } from '../convex/_generated/dataModel';

export function NewTaskForm({ projectId }: { projectId: Id<'projects'> }) {
  const create = useMutation(api.tasks.create);
  const [title, setTitle] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="row"
      onSubmit={async (event) => {
        event.preventDefault();
        setError(null);
        try {
          await create({ projectId, title });
          setTitle('');
        } catch (caught) {
          setError(caught instanceof ConvexError ? (caught.data as { message: string }).message : 'Could not add the task.');
        }
      }}
    >
      <input aria-label="New task" placeholder="Add a task…" value={title} onChange={(event) => setTitle(event.target.value)} />
      <button type="submit" className="primary">
        Add
      </button>
      {error && (
        <span role="alert" className="error">
          {error}
        </span>
      )}
    </form>
  );
}

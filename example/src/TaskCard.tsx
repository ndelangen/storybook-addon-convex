import { useMutation } from 'convex/react';

import { api } from '../convex/_generated/api';
import type { Doc, Id } from '../convex/_generated/dataModel';
import { Avatar } from './Avatar';

export type TaskSummary = {
  _id: Id<'tasks'>;
  title: string;
  status: Doc<'tasks'>['status'];
  commentCount: number;
  assignee: { name: string; color: string } | null;
};

const STATUSES: Array<{ value: TaskSummary['status']; label: string }> = [
  { value: 'todo', label: 'To do' },
  { value: 'doing', label: 'Doing' },
  { value: 'done', label: 'Done' },
];

export function TaskCard({ task, canEdit, onOpen }: { task: TaskSummary; canEdit: boolean; onOpen?: (taskId: Id<'tasks'>) => void }) {
  const setStatus = useMutation(api.tasks.setStatus);
  return (
    <article className="card" aria-label={task.title}>
      <span className="card-title">{task.title}</span>
      <div className="card-meta">
        <span className="row">
          {task.assignee ? <Avatar {...task.assignee} /> : <span className="muted">Unassigned</span>}
          <button type="button" onClick={() => onOpen?.(task._id)} aria-label={`Comments on ${task.title}`}>
            💬 {task.commentCount}
          </button>
        </span>
        {canEdit && (
          <select
            aria-label={`Status of ${task.title}`}
            value={task.status}
            onChange={(event) => void setStatus({ taskId: task._id, status: event.target.value as TaskSummary['status'] })}
          >
            {STATUSES.map((status) => (
              <option key={status.value} value={status.value}>
                {status.label}
              </option>
            ))}
          </select>
        )}
      </div>
    </article>
  );
}

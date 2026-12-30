import { useQuery } from 'convex/react';
import { useState } from 'react';

import { api } from '../convex/_generated/api';
import type { Id } from '../convex/_generated/dataModel';
import { ActivityFeed } from './ActivityFeed';
import { Avatar } from './Avatar';
import { BoardColumn } from './BoardColumn';
import { ErrorBoundary } from './ErrorBoundary';
import { NewTaskForm } from './NewTaskForm';
import { TaskComments } from './TaskComments';
import { TaskSearch } from './TaskSearch';

function Board({ projectId }: { projectId: Id<'projects'> }) {
  const project = useQuery(api.projects.get, { projectId });
  const [openTask, setOpenTask] = useState<Id<'tasks'> | null>(null);
  if (project === undefined) {
    return <p className="muted">Loading…</p>;
  }
  const canEdit = project.role !== 'viewer';
  return (
    <div className="stack">
      <header className="project-header">
        <div className="stack" style={{ gap: 4 }}>
          <h2>{project.name}</h2>
          <span className="muted">{project.description}</span>
          <span className="row" aria-label="Members">
            {project.members.map((member) => (
              <Avatar key={member._id} name={member.name} color={member.color} />
            ))}
          </span>
        </div>
        <div className="stack">
          {canEdit ? <NewTaskForm projectId={projectId} /> : <span className="badge">Read only</span>}
          <TaskSearch projectId={projectId} />
        </div>
      </header>
      <div className="board">
        {(['todo', 'doing', 'done'] as const).map((status) => (
          <BoardColumn key={status} projectId={projectId} status={status} canEdit={canEdit} onOpenTask={setOpenTask} />
        ))}
        <ActivityFeed projectId={projectId} />
      </div>
      {openTask && <TaskComments taskId={openTask} />}
    </div>
  );
}

/** A project's board: tasks by status, search, activity and comments. */
export function ProjectBoard({ projectId }: { projectId: Id<'projects'> }) {
  return (
    <ErrorBoundary>
      <Board projectId={projectId} />
    </ErrorBoundary>
  );
}

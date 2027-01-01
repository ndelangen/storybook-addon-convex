import { usePaginatedQuery, useQuery } from 'convex/react';

import { api } from '../convex/_generated/api';
import type { Id } from '../convex/_generated/dataModel';
import { TaskCard } from './TaskCard';
import type { TaskSummary } from './TaskCard';

const TITLES = { todo: 'To do', doing: 'Doing', done: 'Done' } as const;

/**
 * One status column, five tasks at a time. Uses Convex's real `usePaginatedQuery`; the count in
 * the heading comes from the `taskCounts` aggregate component.
 */
export function BoardColumn({
  projectId,
  status,
  canEdit,
  onOpenTask,
}: {
  projectId: Id<'projects'>;
  status: TaskSummary['status'];
  canEdit: boolean;
  onOpenTask?: (taskId: Id<'tasks'>) => void;
}) {
  const { results, status: loading, loadMore } = usePaginatedQuery(
    api.tasks.listByStatus,
    { projectId, status },
    { initialNumItems: 5 }
  );
  const counts = useQuery(api.tasks.counts, { projectId });
  return (
    <section className={`column column-${status}`} aria-label={TITLES[status]}>
      <h3>
        {TITLES[status]}
        {counts && <span className="column-count"> {counts[status]}</span>}
      </h3>
      {loading === 'LoadingFirstPage' && <span className="muted">Loading…</span>}
      {loading !== 'LoadingFirstPage' && results.length === 0 && <span className="muted">Nothing here.</span>}
      {results.map((task) => (
        <TaskCard key={task._id} task={task} canEdit={canEdit} onOpen={onOpenTask} />
      ))}
      {(loading === 'CanLoadMore' || loading === 'LoadingMore') && (
        <button type="button" disabled={loading === 'LoadingMore'} onClick={() => loadMore(5)}>
          Load more
        </button>
      )}
    </section>
  );
}

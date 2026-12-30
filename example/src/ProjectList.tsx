import { useQuery } from 'convex/react';

import { api } from '../convex/_generated/api';
import type { Id } from '../convex/_generated/dataModel';

/** The viewer's projects. Signed-out visitors see a prompt instead. */
export function ProjectList({ onOpen }: { onOpen?: (projectId: Id<'projects'>) => void }) {
  const viewer = useQuery(api.users.viewer);
  const projects = useQuery(api.projects.mine);
  if (viewer === undefined || projects === undefined) {
    return <p className="muted">Loading…</p>;
  }
  if (viewer === null) {
    return <p>Sign in to see your projects.</p>;
  }
  if (projects.length === 0) {
    return <p>{viewer.name}, you are not in any project yet.</p>;
  }
  return (
    <section className="stack">
      <h2 style={{ margin: 0 }}>{viewer.name}’s projects</h2>
      <ul className="projects">
        {projects.map((project) => (
          <li key={project._id}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <button type="button" onClick={() => onOpen?.(project._id)} style={{ border: 0, padding: 0, fontWeight: 600 }}>
                {project.name}
              </button>
              <span className="badge">{project.role}</span>
            </div>
            <div className="muted">{project.description}</div>
          </li>
        ))}
      </ul>
    </section>
  );
}

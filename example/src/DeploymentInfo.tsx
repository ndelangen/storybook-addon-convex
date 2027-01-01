import { useAction, useQuery } from 'convex/react';
import { useState } from 'react';

import { api } from '../convex/_generated/api';

const time = (ms: number) => new Date(ms).toISOString().slice(11, 16);

/** A small status panel: the deployment's name, its clock, and the board's size. */
export function DeploymentInfo() {
  const info = useQuery(api.deployment.info);
  const reachOut = useAction(api.deployment.reachOut);
  const [outcome, setOutcome] = useState<string | null>(null);
  if (info === undefined) {
    return <p aria-busy="true">Loading…</p>;
  }
  return (
    <section aria-label="Deployment">
      <h2>{info.appName ?? 'Unnamed deployment'}</h2>
      <dl>
        <dt>Server time</dt>
        <dd>{time(info.now)} UTC</dd>
        <dt>First account opened</dt>
        <dd>{info.firstUserCreated === null ? 'never' : `${time(info.firstUserCreated)} UTC`}</dd>
        <dt>Tasks</dt>
        <dd>{info.taskCount}</dd>
      </dl>
      <button type="button" onClick={() => void reachOut().then(setOutcome, (error: Error) => setOutcome(error.message))}>
        Reach out
      </button>
      {outcome && <output>{outcome}</output>}
    </section>
  );
}

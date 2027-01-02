/** A reset starts a new database. Only connected clients can carry their session into it. */
export function resetMutationHistory(
  history: Map<string, Map<number, Record<string, unknown>>>,
  connections: Iterable<{ sessionId: string | null }>
) {
  const active = new Set(Array.from(connections, (connection) => connection.sessionId));
  for (const [session, replies] of history) {
    if (active.has(session)) {
      replies.clear();
    } else {
      history.delete(session);
    }
  }
}

import { ConvexError } from 'convex/values';
import { Component } from 'react';
import type { ReactNode } from 'react';

/** Shows what the backend said when a query refuses, such as a viewer outside the project. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    const { error } = this.state;
    if (!error) {
      return this.props.children;
    }
    const message =
      error instanceof ConvexError && typeof error.data === 'object' && error.data && 'message' in error.data
        ? String(error.data.message)
        : 'Something went wrong.';
    return (
      <p role="alert" className="error">
        {message}
      </p>
    );
  }
}

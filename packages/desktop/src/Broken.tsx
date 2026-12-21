// The window never goes blank: when a part of it fails to draw, this says so, with the error
// and a way back.

import { Component, type ReactNode } from 'react';

export class Broken extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <main className="broken" role="alert">
        <h1>The window stopped working</h1>
        <p>Your project and its chat are safe. Reload the window to carry on.</p>
        <pre>{error.stack || error.message}</pre>
        <button type="button" className="button button--primary" onClick={() => location.reload()}>
          Reload the window
        </button>
      </main>
    );
  }
}

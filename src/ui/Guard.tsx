import { Component } from 'react';
import { App } from './App';

const words = (e: unknown) => (e instanceof Error ? e.message : String(e));

interface State { error: unknown; tries: number; reason: string; }

/**
 * Keeps one error from emptying the page. The first time something throws, the
 * course starts again without 3D. If that fails too, the page says what broke.
 */
export class Guard extends Component<object, State> {
  override state: State = { error: null, tries: 0, reason: '' };
  static getDerivedStateFromError(error: unknown): Partial<State> { return { error: error ?? 'unknown error' }; }
  override componentDidCatch(error: unknown) {
    console.error(error);
    if (this.state.tries === 0) this.setState({ error: null, tries: 1, reason: words(error) });
  }
  override render() {
    const { error, tries, reason } = this.state;
    if (error === null) return <App key={tries} without3d={reason} />;
    if (tries === 0) return null;
    return (
      <main className="halt">
        <h1>This page stopped working</h1>
        <p>Reload the page. If it stops again, open the <a href="#/" onClick={() => setTimeout(() => location.reload())}>list of lessons</a> and pick another one.</p>
        <p><small>What went wrong: {words(error)}</small></p>
      </main>
    );
  }
}

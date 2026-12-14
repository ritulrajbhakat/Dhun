import React from 'react';

interface State {
  error: Error | null;
}

/** Prevents a render exception from blanking the whole party screen. */
export class ErrorBoundary extends React.Component<React.PropsWithChildren, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    // eslint-disable-next-line no-console
    console.error('[dhun] UI crashed:', error, info.componentStack);
  }

  render(): React.ReactNode {
    if (!this.state.error) return this.props.children;
    return (
      <div role="alert" className="h-screen w-screen flex flex-col items-center justify-center gap-4 bg-[#05070d] text-slate-200 p-8 text-center">
        <h1 className="text-2xl font-bold">Something went wrong in the DHUN display</h1>
        <p className="max-w-xl text-sm text-slate-400">{this.state.error.message}</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="px-5 py-2 rounded-lg bg-cyan-500 text-black font-semibold hover:bg-cyan-400"
        >
          Reload
        </button>
      </div>
    );
  }
}

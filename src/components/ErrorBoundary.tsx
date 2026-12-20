import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('GeoSurvey UI ErrorBoundary:', error, info);
  }

  render(): ReactNode {
    if (this.state.error) {
      return (
        <div className="flex h-screen w-screen items-center justify-center bg-[#090C10] p-6 text-slate-100">
          <div className="max-w-lg border border-slate-700 bg-[#11161E] p-6 space-y-3">
            <h1 className="text-base font-semibold text-white">GeoSurvey Interface Recovery</h1>
            <p className="text-xs text-slate-300 leading-relaxed">
              An unexpected error occurred while initializing a workspace component:
            </p>
            <pre className="overflow-x-auto border border-slate-800 bg-[#090C10] p-3 text-[11px] font-mono text-rose-300">
              {this.state.error.message}
            </pre>
            <button
              type="button"
              onClick={() => this.setState({ error: null })}
              className="bg-cyan-600 hover:bg-cyan-500 px-4 py-2 text-xs font-medium text-white transition-colors"
            >
              Retry Workspace
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

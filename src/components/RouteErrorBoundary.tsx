import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, Bug, Home, RotateCcw } from 'lucide-react';
import {
  consumeDebugRenderCrash,
  pushDebugLog,
  useDebugStore,
} from '../lib/debug-store';

interface RouteErrorBoundaryProps {
  routeKey: string;
  onNavigateHome: () => void;
  onNavigateDebug?: () => void;
  children: ReactNode;
}

interface RouteErrorBoundaryState {
  error: Error | null;
  componentStack: string | null;
}

function DevCrashProbe() {
  const { pendingCrashTrigger } = useDebugStore();
  if (pendingCrashTrigger) {
    throw new Error(
      '[Debug Simulator] Intentional render crash triggered to verify RouteErrorBoundary recovery.',
    );
  }
  return null;
}

export class RouteErrorBoundary extends Component<
  RouteErrorBoundaryProps,
  RouteErrorBoundaryState
> {
  state: RouteErrorBoundaryState = {
    error: null,
    componentStack: null,
  };

  static getDerivedStateFromError(error: Error): Partial<RouteErrorBoundaryState> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    consumeDebugRenderCrash();
    const componentStack = info.componentStack ?? null;
    this.setState({ componentStack });
    if (import.meta.env.MODE !== 'production') {
      pushDebugLog({
        level: 'error',
        source: 'render-crash',
        message: `${error.name}: ${error.message}`,
        detail: componentStack ? componentStack.trim().slice(0, 1200) : null,
        stack: error.stack ?? null,
      });
    }
  }

  componentDidUpdate(prevProps: RouteErrorBoundaryProps): void {
    if (this.state.error && prevProps.routeKey !== this.props.routeKey) {
      this.setState({ error: null, componentStack: null });
    }
  }

  private handleReset = (): void => {
    this.setState({ error: null, componentStack: null });
  };

  render(): ReactNode {
    const { error, componentStack } = this.state;

    if (error) {
      const isDev = import.meta.env.MODE !== 'production';
      return (
        <div className="mx-auto my-12 max-w-2xl rounded-2xl border border-red-500/30 bg-[var(--color-surface)] p-6 shadow-2xl">
          <div className="flex items-start gap-4">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-red-500/15 text-red-400">
              <AlertTriangle size={22} />
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="text-lg font-semibold text-[var(--color-text)]">
                This screen hit a render error
              </h2>
              <p className="mt-1 text-sm text-[var(--color-text-muted)]">
                Media Logger caught the failure before the window could go blank. Your data is untouched.
              </p>

              <div className="mt-4 rounded-xl border border-red-500/20 bg-black/30 px-3.5 py-2.5 font-mono text-xs text-red-300 break-words">
                {error.name}: {error.message}
              </div>

              {isDev && (error.stack || componentStack) && (
                <details className="mt-3 rounded-xl border border-white/10 bg-black/25 px-3.5 py-2 text-xs text-[var(--color-text-muted)]">
                  <summary className="cursor-pointer select-none font-medium text-[var(--color-text)]">
                    Stack &amp; component trace
                  </summary>
                  <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-[var(--color-text-muted)]">
                    {[error.stack, componentStack].filter(Boolean).join('\n\n')}
                  </pre>
                </details>
              )}

              <div className="mt-5 flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={this.handleReset}
                  className="inline-flex items-center gap-2 rounded-xl bg-[var(--color-primary)] px-4 py-2 text-xs font-semibold text-white transition hover:brightness-110"
                >
                  <RotateCcw size={14} />
                  Retry Screen
                </button>
                <button
                  type="button"
                  onClick={() => {
                    this.handleReset();
                    this.props.onNavigateHome();
                  }}
                  className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-4 py-2 text-xs font-medium text-[var(--color-text)] transition hover:bg-white/10"
                >
                  <Home size={14} />
                  Go to Dashboard
                </button>
                {isDev && this.props.onNavigateDebug && (
                  <button
                    type="button"
                    onClick={() => {
                      this.handleReset();
                      this.props.onNavigateDebug?.();
                    }}
                    className="inline-flex items-center gap-2 rounded-xl border border-amber-400/30 bg-amber-500/10 px-4 py-2 text-xs font-medium text-amber-200 transition hover:bg-amber-500/20"
                  >
                    <Bug size={14} />
                    Inspect in Debug
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      );
    }

    return (
      <>
        {import.meta.env.MODE !== 'production' && <DevCrashProbe />}
        {this.props.children}
      </>
    );
  }
}

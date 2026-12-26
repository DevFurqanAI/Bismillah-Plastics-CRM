import { useEffect, useState, type ReactNode } from 'react';
import { Button, EmptyState, LoadingState } from '../components/ui';

/// Loading primitives shared by every module.
///
/// These used to live in features/erp/shared, which meant the masters module
/// could not reach them without depending on erp, so it grew its own copy of
/// the same request/abort/retry effect. They are app-level concerns, not ERP
/// ones, so they live here and erp/shared re-exports them for existing imports.
export const errorText = (e: unknown) => e instanceof Error ? e.message : 'Unexpected error.';

export function useLoad<T>(load: (signal: AbortSignal) => Promise<T>, key: string) {
  const [state, setState] = useState<{key: string; data?: T; error?: string}>({key: ''});
  const [attempt, setAttempt] = useState(0);
  const version = JSON.stringify([key, attempt]);
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal).then(data => {
      if (!controller.signal.aborted) setState({key: version, data});
    }).catch(e => {if (!controller.signal.aborted) setState({key: version, error: errorText(e)});});
    return () => controller.abort();
  }, [version]);
  return {data: state.key === version ? state.data : undefined, error: state.key === version ? state.error : undefined,
    loading: state.key !== version, retry: () => setAttempt(n => n + 1)};
}

export function Result<T>({load, children}: {load: ReturnType<typeof useLoad<T>>; children: (data: T) => ReactNode}) {
  if (load.loading) return <LoadingState/>;
  if (load.error !== undefined) return <EmptyState error title="Couldn’t load this view" description={load.error} action={<Button variant="secondary" onClick={load.retry}>Try again</Button>}/>;
  return load.data === undefined ? null : <>{children(load.data)}</>;
}

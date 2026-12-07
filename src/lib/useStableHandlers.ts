import { useMemo, useRef } from "react";

type Handlers = Record<string, (...args: any[]) => unknown>;

/**
 * Returns handlers whose identity never changes but which always call the latest
 * version passed in. Memoised children (such as each history card) then re-render
 * only when their own data changes, not on every parent render.
 */
export function useStableHandlers<T extends Handlers>(handlers: T): T {
  const latest = useRef(handlers);
  latest.current = handlers;
  return useMemo(() => {
    const stable = {} as T;
    for (const name of Object.keys(handlers) as (keyof T)[]) {
      stable[name] = ((...args: unknown[]) => latest.current[name](...args)) as T[keyof T];
    }
    return stable;
    // The set of names is fixed for a component; only the implementations change.
  }, []);
}

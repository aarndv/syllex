import { useCallback, useState } from "react";

type ErrorListener = (message: string) => void;
const listeners = new Set<ErrorListener>();

/** Report errors from any component or non-React code. */
export function reportError(message: string) {
  if (!message) return;
  for (const listener of listeners) listener(message);
}

export function subscribeToErrors(listener: ErrorListener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Keeps existing error state for recovery UI while displaying its message in the popup. */
export function useErrorState(): [string | null, (message: string | null) => void] {
  const [error, setError] = useState<string | null>(null);
  const update = useCallback((message: string | null) => {
    if (message) reportError(message);
    setError(message);
  }, []);
  return [error, update];
}

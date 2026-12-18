import { useCallback, useState, type Dispatch, type SetStateAction } from "react";

export function useScopedState<T>(key: unknown, initial: T): [T, Dispatch<SetStateAction<T>>] {
  const [state, setState] = useState(() => ({ scope: { key }, value: initial }));
  const current = Object.is(state.scope.key, key) ? state : { scope: { key }, value: initial };
  if (current !== state) setState(current);
  const { scope } = current;

  const update = useCallback((action: SetStateAction<T>) => {
    setState(previous => {
      if (previous.scope !== scope) return previous;
      const value = typeof action === "function" ? (action as (prev: T) => T)(previous.value) : action;
      return Object.is(value, previous.value) ? previous : { scope, value };
    });
  }, [scope]);
  return [current.value, update];
}

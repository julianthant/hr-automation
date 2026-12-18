export function createDemoClock(deliver: (tick: number) => void) {
  let tick = 0;
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setInterval> | undefined;

  function subscribe(notify: () => void) {
    listeners.add(notify);
    timer ??= setInterval(() => {
      deliver(++tick);
      for (const listener of listeners) listener();
    }, 1000);
    return () => {
      listeners.delete(notify);
      if (listeners.size) return;
      clearInterval(timer);
      timer = undefined;
    };
  }

  return { subscribe, snapshot: () => tick };
}

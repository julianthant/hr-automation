interface Waiters {
  wakeResolve: (() => void) | null
  shutdownResolve: (() => void) | null
}

// A wake, stop or timeout must disarm both callbacks and its own timer.
// Otherwise an old timeout can clear a newer wait.
export function parkWorker(state: Waiters, ms: number, resolve: () => void): void {
  function finish() {
    clearTimeout(timer)
    if (state.wakeResolve === finish) state.wakeResolve = null
    if (state.shutdownResolve === finish) state.shutdownResolve = null
    resolve()
  }
  const timer = setTimeout(finish, ms)
  timer.unref()
  state.wakeResolve = finish
  state.shutdownResolve = finish
}

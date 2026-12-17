export class KeyedMutex {
  private readonly tails = new Map<string, Promise<unknown>>()
  async runExclusive<T>(key: string, fn: () => Promise<T> | T): Promise<T> {
    const prior = this.tails.get(key) ?? Promise.resolve()
    const run = prior.catch(() => {}).then(() => fn())
    const tail = run.catch(() => {})
    this.tails.set(key, tail)
    try {
      return await run
    } finally {
      if (this.tails.get(key) === tail) this.tails.delete(key)
    }
  }
}

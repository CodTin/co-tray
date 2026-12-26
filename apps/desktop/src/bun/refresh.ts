import { DEFAULT_REFRESH_INTERVAL, type RefreshInterval } from "../refresh-interval"

export function createRefresh<T, U>(
  balance: (manual: boolean, collectedAccounts: Set<string>) => Promise<T>,
  sessions: (collectedAccounts: Set<string>) => Promise<U>,
  onUpdate: (value: { balance?: T; sessions?: U }) => void = () => {},
  onReset: () => void = () => {},
  onProgress: (refreshing: boolean) => void = () => {},
  initialInterval: RefreshInterval = DEFAULT_REFRESH_INTERVAL,
  onComplete: (value: { balance: T; sessions: U }) => { balance: T; sessions: U } = (value) =>
    value,
) {
  let pending: Promise<{ balance: T; sessions: U }> | undefined
  let settlement: Promise<void> = Promise.resolve()
  let generation = 0
  let timer: ReturnType<typeof setInterval> | undefined
  let refreshInterval = initialInterval
  const refresh = (manual = false): Promise<{ balance: T; sessions: U }> => {
    if (!pending) {
      const current = generation
      const collectedAccounts = new Set<string>()
      const operation = Promise.all([
        balance(manual, collectedAccounts).then((value) => {
          if (current === generation) onUpdate({ balance: value })
          return value
        }),
        sessions(collectedAccounts).then((value) => {
          if (current === generation) onUpdate({ sessions: value })
          return value
        }),
      ])
        .then(([balance, sessions]) => {
          const value = { balance, sessions }
          return current === generation ? onComplete(value) : value
        })
        .finally(() => {
          if (pending === operation) {
            pending = undefined
            if (current === generation) onProgress(false)
          }
        })
      pending = operation
      onProgress(true)
    }
    return pending
  }
  function schedule() {
    if (timer) clearInterval(timer)
    timer = setInterval(() => {
      void refresh().catch(() => console.error("Unable to complete scheduled refresh."))
    }, refreshInterval)
  }
  return {
    refresh,
    invalidate(reset = true) {
      const operation = pending
      generation++
      pending = undefined
      if (reset) onReset()
      settlement =
        operation?.then(
          () => undefined,
          () => undefined,
        ) ?? Promise.resolve()
    },
    settle() {
      return settlement
    },
    start() {
      if (!timer) schedule()
    },
    stop() {
      if (timer) clearInterval(timer)
      timer = undefined
    },
    setRefreshInterval(interval: RefreshInterval) {
      if (interval === refreshInterval) return
      refreshInterval = interval
      if (timer) schedule()
    },
    get refreshInterval() {
      return refreshInterval
    },
  }
}

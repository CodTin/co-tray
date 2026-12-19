export function createRefresh<T, U>(
  balance: (manual: boolean) => Promise<T>,
  sessions: () => Promise<U>,
  onUpdate: (value: { balance?: T; sessions?: U }) => void = () => {},
  onReset: () => void = () => {},
  onProgress: (refreshing: boolean) => void = () => {},
) {
  let pending: Promise<{ balance: T; sessions: U }> | undefined
  let generation = 0
  let timer: ReturnType<typeof setInterval> | undefined
  const refresh = (manual = false): Promise<{ balance: T; sessions: U }> => {
    if (!pending) {
      const current = generation
      const operation = Promise.all([
        balance(manual).then((value) => {
          if (current === generation) onUpdate({ balance: value })
          return value
        }),
        sessions().then((value) => {
          if (current === generation) onUpdate({ sessions: value })
          return value
        }),
      ])
        .then(([balance, sessions]) => {
          const value = { balance, sessions }
          return value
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
  return {
    refresh,
    invalidate() {
      generation++
      pending = undefined
      onReset()
    },
    start() {
      if (!timer)
        timer = setInterval(() => {
          void refresh()
        }, 60_000)
    },
    stop() {
      if (timer) clearInterval(timer)
      timer = undefined
    },
  }
}

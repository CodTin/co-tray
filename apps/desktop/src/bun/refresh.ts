export function createRefresh<T, U>(
  balance: (manual: boolean) => Promise<T>,
  sessions: () => Promise<U>,
  onUpdate: (value: { balance: T; sessions: U }) => void = () => {},
) {
  let pending: Promise<{ balance: T; sessions: U }> | undefined
  let timer: ReturnType<typeof setInterval> | undefined
  const refresh = (manual = false) => {
    if (!pending) {
      pending = Promise.all([balance(manual), sessions()])
        .then(([balance, sessions]) => {
          const value = { balance, sessions }
          onUpdate(value)
          return value
        })
        .finally(() => {
          pending = undefined
        })
    }
    return pending
  }
  return {
    refresh,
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

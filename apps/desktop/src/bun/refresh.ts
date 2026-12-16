export function createRefresh<T, U>(balance: () => Promise<T>, sessions: () => Promise<U>) {
  let pending: Promise<{ balance: T; sessions: U }> | undefined
  let timer: ReturnType<typeof setInterval> | undefined
  const refresh = () => {
    if (!pending) {
      pending = Promise.all([balance(), sessions()])
        .then(([balance, sessions]) => ({ balance, sessions }))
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

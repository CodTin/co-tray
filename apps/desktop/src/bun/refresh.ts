export function createRefresh<T, U>(
  balance: (manual: boolean) => Promise<T>,
  sessions: () => Promise<U>,
  onUpdate: (value: { balance?: T; sessions?: U }) => void = () => {},
) {
  let pending: Promise<{ balance: T; sessions: U }> | undefined
  let manualPending: Promise<{ balance: T; sessions: U }> | undefined
  let timer: ReturnType<typeof setInterval> | undefined
  const refresh = (manual = false): Promise<{ balance: T; sessions: U }> => {
    if (pending && manual) {
      manualPending ??= pending
        .then(() => refresh(true))
        .finally(() => {
          manualPending = undefined
        })
      return manualPending
    }
    if (!pending) {
      pending = Promise.all([
        balance(manual).then((value) => {
          onUpdate({ balance: value })
          return value
        }),
        sessions().then((value) => {
          onUpdate({ sessions: value })
          return value
        }),
      ])
        .then(([balance, sessions]) => {
          const value = { balance, sessions }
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

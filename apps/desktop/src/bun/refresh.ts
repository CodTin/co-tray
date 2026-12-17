export function createRefresh<T, U>(
  balance: (manual: boolean) => Promise<T>,
  sessions: () => Promise<U>,
  onUpdate: (value: { balance?: T; sessions?: U }) => void = () => {},
  onReset: () => void = () => {},
) {
  let pending: Promise<{ balance: T; sessions: U }> | undefined
  let manualPending: Promise<{ balance: T; sessions: U }> | undefined
  let pendingManual = false
  let generation = 0
  let timer: ReturnType<typeof setInterval> | undefined
  const refresh = (manual = false): Promise<{ balance: T; sessions: U }> => {
    if (pending && manual && !pendingManual) {
      const currentGeneration = generation
      manualPending ??= pending
        .then(() => {
          if (currentGeneration !== generation) throw new Error('Refresh cancelled')
          return refresh(true)
        })
        .finally(() => {
          if (currentGeneration === generation) manualPending = undefined
        })
      return manualPending
    }
    if (!pending) {
      const current = generation
      pendingManual = manual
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
            pendingManual = false
          }
        })
      pending = operation
    }
    return pending
  }
  return {
    refresh,
    invalidate() {
      generation++
      pending = undefined
      manualPending = undefined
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

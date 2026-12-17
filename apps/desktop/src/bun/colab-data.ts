import { enrichSessions } from './session-metadata'

type Assignment = { endpoint: string; accelerator: string; variant: number }

function failure(error: unknown, item: string) {
  if (
    error instanceof Error &&
    (error.message === 'Sign in required' || error.message === 'OAuth token request failed')
  )
    return 'Sign in required. Please sign in again.'
  if (error instanceof Error && error.name === 'TimeoutError')
    return `${item === 'balance' ? 'Balance' : 'Sessions'} request timed out.`
  return `Unable to read ${item}.`
}

export function createColabData(getToken: () => Promise<string>, timeout = 10000) {
  const shutdown = new AbortController()
  async function query(path: string) {
    const signal = AbortSignal.any([shutdown.signal, AbortSignal.timeout(timeout)])
    {
      signal.throwIfAborted()
      const token = await Promise.race([
        getToken(),
        new Promise<never>((_, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
        ),
      ])
      signal.throwIfAborted()
      const response = await fetch(`https://colab.research.google.com/tun/m/${path}?authuser=0`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        signal,
      })
      if (response.status === 401) throw new Error('Sign in required')
      if (!response.ok) throw new Error('request failed')
      const text = await response.text()
      signal.throwIfAborted()
      return JSON.parse(text.replace(/^\)\]\}'\n/, '')) as unknown
    }
  }
  return {
    stop: () => shutdown.abort(),
    async balance() {
      try {
        const body = (await query('ccu-info')) as { currentBalance?: unknown }
        if (typeof body.currentBalance !== 'number' || !Number.isFinite(body.currentBalance))
          throw new Error('invalid balance')
        return { balance: body.currentBalance }
      } catch (error) {
        return { error: failure(error, 'balance') }
      }
    },
    async sessions(names: Record<string, string> = {}) {
      try {
        const body = (await query('assignments')) as { assignments?: unknown }
        if (!Array.isArray(body.assignments)) throw new Error('invalid sessions')
        const sessions = body.assignments.map((item: Assignment) => {
          if (
            !item ||
            typeof item.endpoint !== 'string' ||
            !item.endpoint ||
            typeof item.accelerator !== 'string' ||
            ![0, 1, 2].includes(item.variant)
          )
            throw new Error('invalid session')
          return {
            endpoint: item.endpoint,
            name: names[item.endpoint] ?? '?',
            hardware:
              item.variant === 2
                ? `TPU ${item.accelerator}`
                : item.variant === 0
                  ? 'CPU'
                  : item.accelerator,
          }
        })
        return { sessions: enrichSessions(sessions) }
      } catch (error) {
        return { error: failure(error, 'sessions') }
      }
    },
  }
}

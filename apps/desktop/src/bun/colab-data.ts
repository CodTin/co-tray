type Assignment = { endpoint: string; accelerator: string; variant: number }

export function createColabData(getToken: () => Promise<string>, timeout = 10000) {
  async function query(path: string) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeout)
    try {
      const token = await getToken()
      const response = await fetch(`https://colab.research.google.com/tun/m/${path}?authuser=0`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        signal: controller.signal,
      })
      if (!response.ok) throw new Error('request failed')
      return JSON.parse((await response.text()).replace(/^\)\]\}'\n/, '')) as unknown
    } finally {
      clearTimeout(timer)
    }
  }
  return {
    async balance() {
      try {
        const body = (await query('ccu-info')) as { currentBalance?: unknown }
        if (typeof body.currentBalance !== 'number' || !Number.isFinite(body.currentBalance))
          throw new Error('invalid balance')
        return { balance: body.currentBalance }
      } catch {
        return { error: 'Unable to read balance.' }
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
        return { sessions }
      } catch {
        return { error: 'Unable to read sessions.' }
      }
    },
  }
}

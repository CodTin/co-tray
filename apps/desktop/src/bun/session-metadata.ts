import { readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

type Session = { endpoint: string; name: string; createdAt?: string; estimated?: boolean }

export function enrichSessions<T extends Session>(
  sessions: T[],
  useNames = true,
  home = homedir(),
): (T & Session)[] {
  const root = join(home, '.config', 'colab-cli')
  if (useNames) {
    try {
      const names: unknown = JSON.parse(readFileSync(join(root, 'sessions.json'), 'utf8'))
      if (names && typeof names === 'object' && !Array.isArray(names))
        for (const [name, value] of Object.entries(names)) {
          if (!value || typeof value !== 'object' || typeof value.endpoint !== 'string') continue
          const session = sessions.find((item) => item.endpoint === value.endpoint)
          if (session) session.name = name
        }
    } catch {}
  }
  try {
    const dir = join(root, 'history')
    for (const file of readdirSync(dir).filter((name) => name.endsWith('.jsonl'))) {
      try {
        for (const line of readFileSync(join(dir, file), 'utf8').split('\n')) {
          try {
            const event = JSON.parse(line)
            if (
              event.event_type !== 'session_created' ||
              typeof event.endpoint !== 'string' ||
              typeof event.timestamp !== 'string' ||
              !Number.isFinite(Date.parse(event.timestamp))
            )
              continue
            const session = sessions.find((item) => item.endpoint === event.endpoint)
            if (
              session &&
              (!session.createdAt ||
                (session.estimated && Date.parse(event.timestamp) > Date.parse(session.createdAt)))
            ) {
              session.createdAt = event.timestamp
              session.estimated = true
            }
          } catch {}
        }
      } catch {}
    }
  } catch {}
  return sessions
}

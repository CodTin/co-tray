import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { existsSync, mkdirSync, rmSync, writeFileSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

type Session = {
  name: string
  endpoint: string
  hardware: string
  createdAt?: string
  estimated?: boolean
}

export type DesktopRPC = {
  bun: {
    requests: {
      platform: { params: undefined; response: string }
      balance: { params: undefined; response: { balance: number } | { error: string } }
      sessions: { params: undefined; response: { sessions: Session[] } | { error: string } }
      retryBalance: { params: undefined; response: { balance: number } | { error: string } }
      smoke: { params: undefined; response: boolean }
      openDashboard: { params: undefined; response: void }
      smokeDashboard: { params: undefined; response: void }
      quitApp: { params: undefined; response: void }
    }
    messages: { ready: string }
  }
  webview: { requests: {}; messages: {} }
}

let pendingBalance: Promise<{ balance: number } | { error: string }> | undefined
const authError =
  'Colab authentication is required. Run colab usage in Terminal to sign in, then retry.'

function balance(retry = false): Promise<{ balance: number } | { error: string }> {
  if (pendingBalance) return pendingBalance
  const dir = join(homedir(), 'Library', 'Application Support', 'co-tray')
  const marker = join(dir, 'auth-check-pending')
  if (!retry && existsSync(marker)) return Promise.resolve({ error: authError })
  try {
    mkdirSync(dir, { recursive: true })
    writeFileSync(marker, '')
  } catch {
    return Promise.resolve({
      error: 'Unable to save authentication state. Check access to Application Support.',
    })
  }
  pendingBalance = new Promise<{ balance: number } | { error: string }>((resolve) => {
    const path = [
      process.env.PATH,
      `${homedir()}/.local/bin`,
      '/opt/homebrew/bin',
      '/usr/local/bin',
      '/usr/bin',
      '/bin',
    ]
      .filter(Boolean)
      .join(':')
    const child = execFile(
      'colab',
      ['usage'],
      { env: { ...process.env, PATH: path }, timeout: 10000, maxBuffer: 1024 * 1024 },
      (error, stdout, stderr) => {
        const authFailed =
          /To authorize colab-cli|Enter the authorization code|No valid default credentials found/i.test(
            stderr + stdout,
          )
        if (!authFailed && !error?.killed) {
          try {
            rmSync(marker, { force: true })
          } catch {
            resolve({
              error: 'Unable to save authentication state. Check access to Application Support.',
            })
            return
          }
        }
        if (error || authFailed) {
          resolve({
            error:
              error?.code === 'ENOENT'
                ? 'Colab CLI not found. Install it in Terminal with: uv tool install google-colab-cli'
                : authFailed
                  ? authError
                  : 'Unable to read balance. Run colab usage in Terminal to check the error.',
          })
          return
        }
        const matches = [
          ...stdout.matchAll(/^Current balance:\s*(\d+(?:\.\d+)?)\s+compute units\s*$/gm),
        ]
        const balance = matches.length === 1 ? Number(matches[0]?.[1]) : NaN
        resolve(
          Number.isFinite(balance)
            ? { balance }
            : { error: 'Unable to read balance. Run colab usage in Terminal to check your CLI.' },
        )
      },
    )
    child.stdin?.end()
  }).finally(() => {
    pendingBalance = undefined
  })
  return pendingBalance
}

export const requests = {
  platform: () => process.platform,
  balance: () => balance(),
  retryBalance: () => balance(true),
  sessions: (): Promise<{ sessions: Session[] } | { error: string }> =>
    new Promise((resolve) => {
      const path = [
        process.env.PATH,
        `${homedir()}/.local/bin`,
        '/opt/homebrew/bin',
        '/usr/local/bin',
        '/usr/bin',
        '/bin',
      ]
        .filter(Boolean)
        .join(':')
      const child = execFile(
        'colab',
        ['sessions'],
        { env: { ...process.env, PATH: path }, timeout: 10000, maxBuffer: 1024 * 1024 },
        (error, stdout) => {
          const fail = {
            error: 'Unable to read sessions. Run colab sessions in Terminal to check your CLI.',
          }
          if (error) return resolve(fail)
          const output = stdout.trim()
          if (output === '[colab] No active sessions found on server.')
            return resolve({ sessions: [] })
          const sessions: Session[] = []
          for (const line of output.split('\n')) {
            const match =
              /^\[([^\]\n]+)\] (\S+) \| Hardware: ([^|\n]+) \| Shape: [^|\n]+ \| Variant: ([^|\n]+?)(?: \| Status: [^|\n]+)?$/.exec(
                line,
              )
            if (!match) return resolve(fail)
            const hardware = match[3]!.trim()
            sessions.push({
              name: match[1]!,
              endpoint: match[2]!,
              hardware: match[4]!.trim() === 'TPU' ? `TPU ${hardware}` : hardware,
            })
          }
          try {
            const dir = join(homedir(), '.config', 'colab-cli', 'history')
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
                        Date.parse(event.timestamp) > Date.parse(session.createdAt))
                    ) {
                      session.createdAt = event.timestamp
                      session.estimated = true
                    }
                  } catch {}
                }
              } catch {}
            }
          } catch {}
          resolve({ sessions })
        },
      )
      child.stdin?.end()
    }),
}

import { execFile } from 'node:child_process'
import { homedir } from 'node:os'

export type DesktopRPC = {
  bun: {
    requests: {
      platform: { params: undefined; response: string }
      balance: { params: undefined; response: { balance: number } | { error: string } }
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

export const requests = {
  platform: () => process.platform,
  balance: (): Promise<{ balance: number } | { error: string }> => {
    if (pendingBalance) return pendingBalance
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
          if (error) {
            resolve({
              error:
                error.code === 'ENOENT'
                  ? 'Colab CLI not found. Install it in Terminal with: uv tool install google-colab-cli'
                  : /To authorize colab-cli|Enter the authorization code|No valid default credentials found/i.test(
                        stderr,
                      )
                    ? 'Colab authentication is required. Run colab usage in Terminal to sign in.'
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
  },
}

import { Database } from 'bun:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { createRefresh } from './refresh'
import type { DesktopRPC } from '../rpc'
import type { createColabData } from './colab-data'

export function createDesktopRefresh(
  data: Pick<ReturnType<typeof createColabData>, 'balance' | 'sessions'>,
  path: string,
  onUpdate: (value: DesktopRPC['webview']['messages']['refreshed']) => void = () => {},
) {
  mkdirSync(dirname(path), { recursive: true })
  const db = new Database(path, { create: true })
  db.run(
    'CREATE TABLE IF NOT EXISTS balance_history (collected_at TEXT NOT NULL, balance REAL NOT NULL)',
  )
  const insert = db.prepare('INSERT INTO balance_history (collected_at, balance) VALUES (?, ?)')
  let generation = 0
  let lastBalance: { balance: number; updatedAt: string } | undefined
  let lastSessions:
    | {
        sessions: NonNullable<Awaited<ReturnType<typeof data.sessions>>['sessions']>
        updatedAt: number
      }
    | undefined
  const scheduler = createRefresh(
    async () => {
      const current = generation
      const result = await data.balance()
      if (current !== generation) return { error: 'Signed out.' }
      if (
        'balance' in result &&
        typeof result.balance === 'number' &&
        Number.isFinite(result.balance)
      ) {
        lastBalance = { balance: result.balance, updatedAt: new Date().toISOString() }
        try {
          insert.run(lastBalance.updatedAt, lastBalance.balance)
        } catch {
          console.error('Unable to save balance history.')
        }
        return lastBalance
      }
      return { ...lastBalance, error: 'error' in result ? result.error : 'Unable to read balance.' }
    },
    async () => {
      const current = generation
      const result = await data.sessions()
      if (current !== generation) return { error: 'Signed out.' }
      if ('sessions' in result && result.sessions) {
        lastSessions = { sessions: result.sessions, updatedAt: Date.now() }
        return lastSessions
      }
      return { ...lastSessions, error: result.error ?? 'Unable to read sessions.' }
    },
    onUpdate,
    () => {
      generation++
      lastBalance = undefined
      lastSessions = undefined
    },
  )
  return {
    ...scheduler,
    close: () => {
      scheduler.stop()
      db.close()
    },
  }
}

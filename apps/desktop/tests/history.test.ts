import { test, expect } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { createColabData } from '../src/bun/colab-data'
import { createDesktopRefresh } from '../src/bun/desktop-refresh'

test('refresh persists valid balances across restarts without sensitive responses', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'co-tray-history-'))
  const path = join(dir, 'history.sqlite')
  const original = globalThis.fetch
  let balance: unknown = 0
  globalThis.fetch = Object.assign(
    async (input: string | URL | Request) => {
      if ((input instanceof Request ? input.url : input.toString()).includes('ccu-info'))
        return Response.json({ currentBalance: balance, secret: 'raw-secret-marker' })
      return new Response('private-session-marker', { status: 500 })
    },
    { preconnect: original.preconnect },
  )
  try {
    const data = createColabData(async () => 'credential-marker')
    let desktop = createDesktopRefresh(data, path)
    await desktop.refresh()
    await desktop.refresh()
    balance = 'invalid'
    await desktop.refresh()
    desktop.close()
    balance = 4.5
    desktop = createDesktopRefresh(data, path)
    await desktop.refresh()
    desktop.close()
    const db = new Database(path, { readonly: true })
    const rows = db.query('SELECT * FROM balance_history ORDER BY rowid').all() as {
      balance: number
      collected_at: string
    }[]
    db.close()
    expect(rows.map((row) => row.balance)).toEqual([0, 0, 4.5])
    for (const row of rows) expect(new Date(row.collected_at).toISOString()).toBe(row.collected_at)
    const bytes = readFileSync(path).toString('latin1')
    for (const marker of ['raw-secret-marker', 'private-session-marker', 'credential-marker'])
      expect(bytes).not.toContain(marker)
  } finally {
    globalThis.fetch = original
    rmSync(dir, { recursive: true, force: true })
  }
})

test('refresh retains sessions by endpoint across restarts even when balance fails', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'co-tray-sessions-'))
  const path = join(dir, 'history.sqlite')
  let sessions = [
    {
      endpoint: 'one',
      name: 'same',
      hardware: 'T4',
      createdAt: '2025-01-01T00:00:00Z',
      estimated: true,
    },
    { endpoint: 'two', name: 'same', hardware: 'CPU', raw: 'session-secret-marker' },
  ]
  const data = {
    balance: async () => ({ error: 'unavailable' }),
    sessions: async () => ({ sessions }),
  }
  try {
    let desktop = createDesktopRefresh(data, path)
    await desktop.refresh()
    desktop.close()
    sessions = [{ ...sessions[0]!, hardware: 'A100' }, sessions[1]!]
    desktop = createDesktopRefresh(data, path)
    await desktop.refresh()
    desktop.close()
    const db = new Database(path, { readonly: true })
    const rows = db.query('SELECT * FROM session_history ORDER BY endpoint').all() as any[]
    db.close()
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({
      endpoint: 'one',
      name: 'same',
      hardware: 'A100',
      created_at: '2025-01-01T00:00:00.000Z',
      created_at_source: 'estimated',
    })
    expect(rows[1]).toMatchObject({
      endpoint: 'two',
      name: 'same',
      created_at: null,
      created_at_source: null,
    })
    expect(readFileSync(path).toString('latin1')).not.toContain('session-secret-marker')
    for (const row of rows) {
      expect(new Date(row.first_observed_at).toISOString()).toBe(row.first_observed_at)
      expect(new Date(row.last_observed_at).toISOString()).toBe(row.last_observed_at)
      expect(row.last_observed_at >= row.first_observed_at).toBe(true)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('only complete session lists change activity across restarts', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'co-tray-activity-'))
  const path = join(dir, 'history.sqlite')
  let result: any = { sessions: [{ endpoint: 'one', name: 'one', hardware: 'CPU' }] }
  const data = { balance: async () => ({ error: 'offline' }), sessions: async () => result }
  const rows = () => {
    const db = new Database(path, { readonly: true })
    const records = db.query('SELECT * FROM session_history ORDER BY endpoint').all() as any[]
    db.close()
    return records
  }
  try {
    let desktop = createDesktopRefresh(data, path)
    await desktop.refresh()
    expect(rows()[0]).toMatchObject({ active: 1, ended_at: null })
    result = { error: 'offline' }
    await desktop.refresh()
    result = { sessions: [], error: 'incomplete' }
    await desktop.refresh()
    expect(rows()[0].active).toBe(1)
    result = { sessions: [] }
    await desktop.refresh()
    expect(rows()[0]).toMatchObject({ active: 0, ended_at: null })
    desktop.close()
    const db = new Database(path)
    db.run("UPDATE session_history SET ended_at = '2025-01-02T00:00:00.000Z'")
    db.close()
    desktop = createDesktopRefresh(data, path)
    result = { sessions: [{ endpoint: 'one', name: 'one', hardware: 'T4' }] }
    await desktop.refresh()
    desktop.close()
    expect(rows()).toHaveLength(1)
    expect(rows()[0]).toMatchObject({
      active: 1,
      ended_at: '2025-01-02T00:00:00.000Z',
      hardware: 'T4',
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

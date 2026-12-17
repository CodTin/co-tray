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

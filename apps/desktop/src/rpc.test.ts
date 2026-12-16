import { defineElectrobunRPC } from 'electrobun/rpc'
import { expect, test, vi } from 'vite-plus/test'
import { requests, type DesktopRPC } from './rpc'

test('WebView 读取主进程平台并回传就绪消息', async () => {
  const ready = vi.fn()
  const main = defineElectrobunRPC<DesktopRPC, 'bun'>('bun', {
    handlers: { requests, messages: { ready } },
  })
  const view = defineElectrobunRPC<DesktopRPC, 'webview'>('webview', { handlers: {} })
  let receiveMain: (packet: unknown) => void
  let receiveView: (packet: unknown) => void
  main.setTransport({
    registerHandler: (handler) => {
      receiveMain = handler
    },
    send: (packet) => receiveView(packet),
  })
  view.setTransport({
    registerHandler: (handler) => {
      receiveView = handler
    },
    send: (packet) => receiveMain(packet),
  })
  const platform = await view.request.platform()
  expect(platform).toBe(process.platform)
  await view.send.ready(platform)
  expect(ready).toHaveBeenCalledWith(platform)
})

test('RPC reads the current balance from CLI output', async () => {
  const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const path = await import('node:path')
  const dir = mkdtempSync(path.join(tmpdir(), 'co-tray-cli-'))
  const oldPath = process.env.PATH
  const oldHome = process.env.HOME
  try {
    process.env.PATH = dir
    process.env.HOME = dir
    writeFileSync(
      path.join(dir, 'colab'),
      '#!/bin/sh\nprintf "Usage rate: 99/hr\\nCurrent balance: 0 compute units\\nExtra: yes\\n"\n',
      { mode: 0o755 },
    )
    const main = defineElectrobunRPC<DesktopRPC, 'bun'>('bun', {
      handlers: { requests, messages: { ready: () => {} } },
    })
    const view = defineElectrobunRPC<DesktopRPC, 'webview'>('webview', { handlers: {} })
    let receiveMain: (packet: unknown) => void
    let receiveView: (packet: unknown) => void
    main.setTransport({
      registerHandler: (handler) => {
        receiveMain = handler
      },
      send: (packet) => receiveView(packet),
    })
    view.setTransport({
      registerHandler: (handler) => {
        receiveView = handler
      },
      send: (packet) => receiveMain(packet),
    })
    expect(await Promise.all([view.request.balance(), view.request.balance()])).toEqual([
      { balance: 0 },
      { balance: 0 },
    ])
    writeFileSync(
      path.join(dir, 'colab'),
      '#!/bin/sh\nprintf "Current balance: 12.34 compute units\\nUsage rate: 99/hr\\n"\n',
      { mode: 0o755 },
    )
    expect(await view.request.balance()).toEqual({ balance: 12.34 })
    writeFileSync(path.join(dir, 'colab'), '#!/bin/sh\nprintf "Usage rate: 99/hr\\n"\n', {
      mode: 0o755,
    })
    expect(await view.request.balance()).toEqual({
      error: expect.stringContaining('Unable to read balance'),
    })
    writeFileSync(
      path.join(dir, 'colab'),
      '#!/bin/sh\nprintf "To authorize colab-cli, visit this URL in any browser:\n" >&2\nexit 1\n',
      { mode: 0o755 },
    )
    expect(await view.request.balance()).toEqual({ error: expect.stringContaining('sign in') })
    expect(await view.request.balance()).toEqual({ error: expect.stringContaining('sign in') })
    expect(await view.request.sessions()).toEqual({ error: expect.stringContaining('sign in') })
    writeFileSync(
      path.join(dir, 'colab'),
      '#!/bin/sh\nprintf "Current balance: 5 compute units\\n"\n',
      { mode: 0o755 },
    )
    expect(await view.request.balance()).toEqual({ error: expect.stringContaining('sign in') })
    expect(await view.request.retryBalance()).toEqual({ balance: 5 })
    expect(await view.request.balance()).toEqual({ balance: 5 })
    writeFileSync(
      path.join(dir, 'colab'),
      '#!/bin/sh\nprintf "service unavailable\n" >&2\nexit 1\n',
      { mode: 0o755 },
    )
    expect(await view.request.balance()).toEqual({
      error: expect.not.stringContaining('sign in'),
    })
    writeFileSync(
      path.join(dir, 'colab'),
      '#!/bin/sh\nprintf "[colab] No active sessions found on server.\\n"\n',
      { mode: 0o755 },
    )
    expect(await view.request.sessions()).toEqual({ sessions: [] })
    writeFileSync(path.join(dir, 'colab'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
    expect(await view.request.balance()).toEqual({ error: expect.stringContaining('colab usage') })
    rmSync(path.join(dir, 'colab'))
    expect(await view.request.balance()).toEqual({
      error: expect.stringContaining('uv tool install google-colab-cli'),
    })
    writeFileSync(
      path.join(dir, 'colab'),
      '#!/bin/sh\nprintf "Current balance: 7.25 compute units\n"\n',
      { mode: 0o755 },
    )
    expect(await view.request.balance()).toEqual({ balance: 7.25 })
  } finally {
    process.env.PATH = oldPath
    process.env.HOME = oldHome
    rmSync(dir, { recursive: true, force: true })
  }
})

test('RPC reports sessions and rejects unrecognized CLI output', async () => {
  const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const path = await import('node:path')
  const dir = mkdtempSync(path.join(tmpdir(), 'co-tray-sessions-'))
  const oldPath = process.env.PATH
  const oldHome = process.env.HOME
  try {
    process.env.PATH = dir
    process.env.HOME = dir
    const output = (value: string) =>
      writeFileSync(path.join(dir, 'colab'), `#!/bin/sh\ncat <<'OUTPUT'\n${value}\nOUTPUT\n`, {
        mode: 0o755,
      })
    const main = defineElectrobunRPC<DesktopRPC, 'bun'>('bun', {
      handlers: { requests, messages: { ready: () => {} } },
    })
    const view = defineElectrobunRPC<DesktopRPC, 'webview'>('webview', { handlers: {} })
    let receiveMain: (packet: unknown) => void
    let receiveView: (packet: unknown) => void
    main.setTransport({
      registerHandler: (handler) => {
        receiveMain = handler
      },
      send: (packet) => receiveView(packet),
    })
    view.setTransport({
      registerHandler: (handler) => {
        receiveView = handler
      },
      send: (packet) => receiveMain(packet),
    })
    output('[colab] No active sessions found on server.')
    expect(await view.request.sessions()).toEqual({ sessions: [] })
    output(
      '[same] endpoint-1 | Hardware: T4 | Shape: Standard | Variant: GPU\n[same] endpoint-2 | Hardware: CPU | Shape: Standard | Variant: DEFAULT\n[third] endpoint-3 | Hardware: V5E1 | Shape: Standard | Variant: TPU',
    )
    expect(await view.request.sessions()).toEqual({
      sessions: [
        { name: 'same', endpoint: 'endpoint-1', hardware: 'T4' },
        { name: 'same', endpoint: 'endpoint-2', hardware: 'CPU' },
        { name: 'third', endpoint: 'endpoint-3', hardware: 'TPU V5E1' },
      ],
    })
    output(
      Array.from(
        { length: 6 },
        (_, index) =>
          `[long session name ${index}] endpoint-${index} | Hardware: T4 | Shape: Standard | Variant: GPU`,
      ).join('\n'),
    )
    const six = await view.request.sessions()
    expect('sessions' in six && six.sessions).toHaveLength(6)
    output('unexpected output')
    expect(await view.request.sessions()).toEqual({
      error: expect.stringContaining('Unable to read sessions'),
    })
  } finally {
    process.env.PATH = oldPath
    process.env.HOME = oldHome
    rmSync(dir, { recursive: true, force: true })
  }
})

test('RPC matches ready events by endpoint, not session name', async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const path = await import('node:path')
  const dir = mkdtempSync(path.join(tmpdir(), 'co-tray-time-'))
  const oldPath = process.env.PATH
  const oldHome = process.env.HOME
  try {
    process.env.PATH = dir
    process.env.HOME = dir
    const history = path.join(dir, '.config/colab-cli/history')
    mkdirSync(history, { recursive: true })
    writeFileSync(
      path.join(history, 'same.jsonl'),
      JSON.stringify({
        event_type: 'session_created',
        endpoint: 'endpoint-2',
        timestamp: '2026-01-01T00:00:00Z',
      }) +
        '\n' +
        JSON.stringify({
          event_type: 'session_created',
          endpoint: 'endpoint-1',
          timestamp: '2026-01-02T00:00:00Z',
        }) +
        '\n',
    )
    writeFileSync(
      path.join(dir, 'colab'),
      '#!/bin/sh\nprintf "[same] endpoint-1 | Hardware: T4 | Shape: Standard | Variant: GPU | Created: 2025-12-01T00:00:00Z\\n[same] endpoint-2 | Hardware: T4 | Shape: Standard | Variant: GPU\\n"\n',
      { mode: 0o755 },
    )
    expect(await requests.sessions()).toEqual({
      sessions: [
        { name: 'same', endpoint: 'endpoint-1', hardware: 'T4', createdAt: '2025-12-01T00:00:00Z' },
        {
          name: 'same',
          endpoint: 'endpoint-2',
          hardware: 'T4',
          createdAt: '2026-01-01T00:00:00Z',
          estimated: true,
        },
      ],
    })
  } finally {
    process.env.PATH = oldPath
    process.env.HOME = oldHome
    rmSync(dir, { recursive: true, force: true })
  }
})

test('concurrent sessions calls share one CLI request and respect the auth gate', async () => {
  const { mkdtempSync, writeFileSync, readFileSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const path = await import('node:path')
  const dir = mkdtempSync(path.join(tmpdir(), 'co-tray-concurrent-'))
  const oldPath = process.env.PATH
  const oldHome = process.env.HOME
  try {
    process.env.PATH = dir
    process.env.HOME = dir
    writeFileSync(
      path.join(dir, 'colab'),
      '#!/bin/sh\necho call >> "$HOME/calls"\nsleep 0.1\nprintf "[colab] No active sessions found on server.\\n"\n',
      { mode: 0o755 },
    )
    expect(await Promise.all([requests.sessions(), requests.sessions()])).toEqual([
      { sessions: [] },
      { sessions: [] },
    ])
    expect(readFileSync(path.join(dir, 'calls'), 'utf8')).toBe('call\n')
    writeFileSync(
      path.join(dir, 'colab'),
      '#!/bin/sh\necho call >> "$HOME/calls"\necho "To authorize colab-cli" >&2\nexit 1\n',
      { mode: 0o755 },
    )
    expect(await requests.sessions()).toEqual({ error: expect.stringContaining('sign in') })
    expect(await requests.sessions()).toEqual({ error: expect.stringContaining('sign in') })
    expect(readFileSync(path.join(dir, 'calls'), 'utf8')).toBe('call\ncall\n')
  } finally {
    process.env.PATH = oldPath
    process.env.HOME = oldHome
    rmSync(dir, { recursive: true, force: true })
  }
})

test('stopping queries prevents a waiting session query from starting', async () => {
  const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const path = await import('node:path')
  const dir = mkdtempSync(path.join(tmpdir(), 'co-tray-stop-'))
  const oldPath = process.env.PATH
  const oldHome = process.env.HOME
  try {
    process.env.PATH = dir
    process.env.HOME = dir
    writeFileSync(
      path.join(dir, 'colab'),
      '#!/bin/sh\necho started >> "$HOME/calls"\nexec sleep 10\n',
      { mode: 0o755 },
    )
    const { requests, stopQueries } = await import('./rpc')
    const balance = requests.balance()
    const sessions = requests.sessions()
    stopQueries()
    await balance
    expect(await sessions).toEqual({ error: 'Stopped' })
  } finally {
    process.env.PATH = oldPath
    process.env.HOME = oldHome
    rmSync(dir, { recursive: true, force: true })
  }
})

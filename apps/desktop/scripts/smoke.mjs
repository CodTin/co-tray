import { execFileSync } from 'node:child_process'
import { strict as assert } from 'node:assert'

const output = execFileSync('electrobun', ['run'], {
  env: { ...process.env, CO_TRAY_SMOKE: '1', CO_TRAY_HMR: '0' },
  shell: process.platform === 'win32',
  timeout: 30000,
  encoding: 'utf8',
})
for (const marker of [
  'CO_TRAY_STARTED',
  'CO_TRAY_PANEL_OPEN',
  'CO_TRAY_PANEL_CLOSED',
  'CO_TRAY_DASHBOARD_OPEN',
  'CO_TRAY_DASHBOARD_FOCUSED',
  'CO_TRAY_DASHBOARD_CLOSED',
  'CO_TRAY_DASHBOARD_REOPENED',
  'CO_TRAY_QUIT',
]) {
  assert.ok(output.includes(marker), output)
}
assert.ok(output.includes('CO_TRAY_READY=' + process.platform), output)
console.log('Desktop RPC OK:', process.platform)

import { execFileSync } from 'node:child_process'
import { strict as assert } from 'node:assert'

const output = execFileSync('electrobun', ['run'], {
  env: { ...process.env, CO_TRAY_SMOKE: '1', CO_TRAY_HMR: '0' },
  shell: process.platform === 'win32',
  timeout: 30000,
  encoding: 'utf8',
})
assert.ok(output.includes('CO_TRAY_READY=' + process.platform), output)
console.log('Desktop RPC OK:', process.platform)

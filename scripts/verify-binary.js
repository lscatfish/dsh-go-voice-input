import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { validateRecording } from '../src/recorder.js'

const exe = resolve('bin', 'dsh-go-recorder.exe')
const file = readFileSync(exe)
assert.equal(file.readUInt16LE(0), 0x5a4d)
assert.equal(file.readUInt16LE(file.readUInt32LE(0x3c) + 4), 0x8664)
for (const arg of ['--self-test', '--ui-test']) {
  const result = spawnSync(exe, [arg], { windowsHide: true, timeout: 5000 })
  assert.equal(result.status, 0, 'Recorder check failed: ' + arg)
  if (arg === '--self-test') {
    assert.equal(validateRecording(result.stdout).length, 16044)
    assert.ok(result.stdout.subarray(44).every(byte => byte === 0))
  } else assert.equal(result.stdout.length, 0)
}
console.log('Windows x64 recorder, silent WAV and window lifecycle checks passed.')

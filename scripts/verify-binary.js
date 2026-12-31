import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { validateRecording } from '../src/recorder.js'

const path = new URL('../bin/recorder.node', import.meta.url)
const file = readFileSync(path)
assert.equal(file.readUInt16LE(0), 0x5a4d)
assert.equal(file.readUInt16LE(file.readUInt32LE(0x3c) + 4), 0x8664)
const addon = createRequire(import.meta.url)('../bin/recorder.node')
for (const fn of ['localClick', 'start', 'poll', 'finish', 'cancel', 'selfTest']) assert.equal(typeof addon[fn], 'function')
assert.equal(addon.localClick(0, 0, 0), false)
const silent = validateRecording(addon.selfTest())
assert.equal(silent.length, 16044)
assert.ok(silent.subarray(44).every(byte => byte === 0))
addon.cancel()
assert.throws(() => addon.finish(), { code: 'focus' })
assert.throws(() => addon.poll(), { code: 'focus' })
addon.cancel()
console.log('Windows x64 recorder, invalid client rejection and silent WAV verified on ' + process.version)

import { createRequire } from 'node:module'
import { AsrError } from './error.js'

const require = createRequire(import.meta.url)
const maxBytes = 44 + 64 * 1024 * 1024

export function validateRecording(data) {
  if (!Buffer.isBuffer(data) || data.length < 46 || data.length > maxBytes || data.length % 2 !== 0
    || data.toString('ascii', 0, 4) !== 'RIFF' || data.readUInt32LE(4) !== data.length - 8
    || data.toString('ascii', 8, 16) !== 'WAVEfmt ' || data.readUInt32LE(16) !== 16
    || data.readUInt16LE(20) !== 1 || data.readUInt16LE(22) !== 1 || data.readUInt32LE(24) !== 16000
    || data.readUInt32LE(28) !== 32000 || data.readUInt16LE(32) !== 2 || data.readUInt16LE(34) !== 16
    || data.toString('ascii', 36, 40) !== 'data' || data.readUInt32LE(40) !== data.length - 44) {
    throw new AsrError('recorder', 'Invalid Windows recording.')
  }
  return data
}

// Loading the module never opens an input device.
export function recorderModule() {
  if (process.platform !== 'win32' || process.arch !== 'x64') {
    throw new AsrError('platform', 'Requires a Windows x64 Host.')
  }
  try { return require('../bin/recorder.node') }
  catch { throw new AsrError('recorder', 'Reinstall the Windows x64 release.') }
}

export function openRecorder() {
  const device = recorderModule()
  device.start()
  return device
}

// Recording spans two distinct taps. No bridge invocation or timer counts down
// while the microphone is open. The interval only drains native WinMM buffers.
export function capture(open, signal, onFrame, onError) {
  signal.throwIfAborted()
  const device = open()
  let timer
  let closed = false
  function release() {
    if (closed) return
    closed = true
    clearInterval(timer)
    signal.removeEventListener('abort', release)
    process.off('exit', release)
    try { device.cancel() } catch { /* native cancellation is idempotent */ }
  }
  function finish() {
    if (closed) throw new AsrError('recorder', 'Recorder is closed.')
    try { return validateRecording(device.finish()) }
    finally { release() }
  }
  function tick() {
    if (closed) return
    try { onFrame(device.poll()) }
    catch (error) {
      release()
      onError(error)
    }
  }
  // Explicit process.exit() can skip Node-API environment cleanup.
  process.once('exit', release)
  signal.addEventListener('abort', release, { once: true })
  if (signal.aborted) {
    release()
    signal.throwIfAborted()
  }
  timer = setInterval(tick, 20)
  return finish
}

import { createRequire } from 'node:module'
import { AsrError } from './error.js'

const require = createRequire(import.meta.url)
const maxBytes = 44 + 40 * 32000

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

// Loading the JS bundle never opens the device. Only the native arm / F8
// handshake can enter capture. No child process or audio file is involved.
export function openRecorder() {
  if (process.platform !== 'win32' || process.arch !== 'x64') {
    throw new AsrError('platform', 'Requires a Windows x64 Host.')
  }
  let device
  try { device = require('../bin/recorder.node') }
  catch { throw new AsrError('recorder', 'Reinstall the Windows x64 release.') }
  device.arm()
  return device
}

// WinMM buffers on the device. Poll on Node's own loop and update the dock
// separately at its slower refresh rate. Abort always closes the mic first.
export function readClip(open, run, signal, onFrame) {
  signal.throwIfAborted()
  const device = open()
  return new Promise((resolve, reject) => {
    let timer
    let closed = false
    function release() {
      if (closed) return
      closed = true
      clearInterval(timer)
      signal.removeEventListener('abort', abort)
      process.off('exit', release)
      run.finish = undefined
      try { device.cancel() }
      catch { reject(new AsrError('recorder', 'Could not reset the device.')) }
    }
    function fail(error) {
      if (closed) return
      release()
      reject(error)
    }
    function abort() { fail(signal.reason) }
    run.finish = () => {
      if (closed) return
      try {
        const audio = validateRecording(device.finish())
        release()
        resolve(audio)
      } catch (error) { fail(error) }
    }
    function tick() {
      if (closed) return
      try {
        const frame = device.poll()
        if (frame.phase === 'finish') run.finish()
        else onFrame(frame)
      } catch (error) { fail(error) }
    }
    // Explicit process.exit() can skip Node-API environment cleanup.
    // Close synchronously while the addon is still loaded.
    process.once('exit', release)
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) return abort()
    timer = setInterval(tick, 20)
    tick()
  })
}

import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { AsrError } from './error.js'

const exe = fileURLToPath(new URL('../bin/dsh-go-recorder.exe', import.meta.url))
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

// No shell, file arguments, server addresses or credentials are passed to the recorder.
export function capture(signal, chinese) {
  signal.throwIfAborted()
  if (process.platform !== 'win32' || process.arch !== 'x64') {
    throw new AsrError('platform', 'This build requires a Windows x64 Host.')
  }
  return new Promise((resolve, reject) => {
    const child = spawn(exe, [chinese ? '--zh' : '--en'], {
      stdio: ['ignore', 'pipe', 'ignore'],
      env: { SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR },
      cwd: fileURLToPath(new URL('../bin/', import.meta.url)),
    })
    const cancel = () => child.kill()
    signal.addEventListener('abort', cancel, { once: true })
    let size = 0
    let failed = false
    const chunks = []
    child.on('error', () => { failed = true })
    child.stdout.on('error', () => { failed = true; cancel() })
    child.stdout.on('data', chunk => {
      size += chunk.length
      if (size > maxBytes) { failed = true; cancel() }
      else chunks.push(chunk)
    })
    child.once('close', code => {
      signal.removeEventListener('abort', cancel)
      if (signal.aborted) return reject(signal.reason)
      if (!failed && code === 2) return resolve(null)
      if (failed || code !== 0) return reject(new AsrError('recorder', 'Recorder unavailable.'))
      resolve(Buffer.concat(chunks))
    })
  })
}

import { X509Certificate } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { AsrError } from './error.js'

function invalid(message = 'Check the Custom ASR configuration on the DSH Host.') {
  throw new AsrError('service-unavailable', message)
}

function checkObject(value, fields) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some(k => !fields.includes(k))) invalid()
}

function configPath(env) {
  const home = process.platform === 'win32'
    ? env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
    : env.XDG_CONFIG_HOME || join(homedir(), '.config')
  const path = env.DSH_ASR_CONFIG ?? join(home, 'dsh-custom-asr', 'config.json')
  if (!isAbsolute(path)) invalid('Custom ASR needs an absolute configuration path.')
  return path
}

// Read each endpoint's credentials separately. A fallback never inherits the primary's key or CA.
function credentials(entry, dir, env) {
  if (entry.apiKeyFile === undefined && entry.apiKeyEnv === undefined) return {}
  if (entry.apiKeyFile !== undefined && entry.apiKeyEnv !== undefined) invalid()
  let key
  if (entry.apiKeyEnv !== undefined) {
    if (typeof entry.apiKeyEnv !== 'string' || !/^[A-Za-z_]\w*$/.test(entry.apiKeyEnv)) invalid()
    key = env[entry.apiKeyEnv]
  } else {
    try {
      key = readFileSync(resolve(dir, entry.apiKeyFile), 'utf8').trim()
    } catch {
      // Never expose paths or filesystem errors in the client.
    }
  }
  if (typeof key !== 'string' || !/^[\x21-\x7e]{1,8192}$/.test(key)) {
    throw new AsrError('api-key-invalid', 'Check the Custom ASR key on the DSH Host.')
  }
  return { key }
}

function endpoint(entry, dir, env) {
  checkObject(entry, ['url', 'caFile', 'apiKeyFile', 'apiKeyEnv', 'connectTimeoutMs'])
  if (typeof entry.url !== 'string' || !URL.canParse(entry.url)) invalid()
  const url = new URL(entry.url)
  const loopback = ['127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    invalid('Custom ASR requires HTTPS except on a loopback IP.')
  }
  if (url.username || url.password || url.search || url.hash || url.pathname === '/') {
    invalid('Use a complete transcription URL without credentials, query or fragment.')
  }
  const connectMs = entry.connectTimeoutMs ?? 10_000
  if (!Number.isInteger(connectMs) || connectMs < 100 || connectMs > 60_000) invalid()
  let ca
  if (entry.caFile !== undefined) {
    if (url.protocol !== 'https:') invalid()
    try {
      ca = new X509Certificate(readFileSync(resolve(dir, entry.caFile))).toString()
    } catch {
      invalid('Check the Custom ASR certificate on the DSH Host.')
    }
  }
  return { url, ca, connectMs, ...credentials(entry, dir, env) }
}

export function readConfig(env = process.env) {
  const file = configPath(env)
  let config
  try {
    config = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  } catch {
    invalid('Create a valid Custom ASR config.json on the DSH Host.')
  }
  checkObject(config, ['model', 'primary', 'fallback'])
  const { model, primary, fallback } = config
  if (typeof model !== 'string' || !model.trim() || model.length > 256 || /[\r\n]/.test(model)) invalid()
  const endpoints = [endpoint(primary, dirname(file), env)]
  if (fallback !== undefined) {
    const backup = endpoint(fallback, dirname(file), env)
    if (backup.url.href === endpoints[0].url.href) invalid('Custom ASR endpoints must be distinct.')
    endpoints.push(backup)
  }
  return { model: model.trim(), endpoints }
}

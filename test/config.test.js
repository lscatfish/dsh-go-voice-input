import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, rmdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import { readConfig } from '../src/config.js'

function fixture(t) {
  mkdirSync('.cache', { recursive: true })
  const dir = mkdtempSync(resolve('.cache', 'config-'))
  const file = resolve(dir, 'config.json')
  const key = resolve(dir, 'test.key')
  t.after(() => {
    rmSync(file, { force: true })
    rmSync(key, { force: true })
    rmdirSync(dir)
  })
  const env = { DSH_ASR_CONFIG: file, FAKE_ASR_KEY: 'mock-token' }
  return {
    key, env,
    load(primary, fallback) {
      writeFileSync(file, JSON.stringify({ model: 'test-model', primary, fallback }))
      return readConfig(env)
    },
  }
}

const url = 'https://primary.example.org/v1/audio/transcriptions'
const backup = 'https://backup.example.org/v1/audio/transcriptions'

test('an explicit host file selects the model and keeps the two credentials separate', t => {
  const { key, load } = fixture(t)
  writeFileSync(key, 'file-token\n')
  const config = load({ url, apiKeyFile: 'test.key', connectTimeoutMs: 500 },
    { url: backup, apiKeyEnv: 'FAKE_ASR_KEY' })
  assert.equal(config.model, 'test-model')
  assert.equal(config.endpoints[0].key, 'file-token')
  assert.equal(config.endpoints[0].connectMs, 500)
  assert.equal(config.endpoints[1].key, 'mock-token')
  assert.equal(load({ url, apiKeyFile: 'test.key' }, { url: backup }).endpoints[1].key, undefined)
})

test('rejects ambiguous or unsafe destinations and misspelled settings', t => {
  const { load } = fixture(t)
  const embeddedLogin = new URL(url)
  embeddedLogin.username = 'example'
  embeddedLogin.password = 'invalid'
  for (const unsafe of [
    'http://asr.example.org/transcribe', 'http://localhost/transcribe',
    embeddedLogin.href, 'https://example.org/transcribe?key=hidden',
    'https://example.org/transcribe#fragment', 'file:///transcribe', 'not-a-url', 'https://example.org/',
  ]) {
    assert.throws(() => load({ url: unsafe }), { code: 'service-unavailable' })
  }
  for (const extra of [
    { apiKey: 'unrecognized-field' }, { connectTimeoutMs: 0 }, { apiKeyFile: 'k', apiKeyEnv: 'K' },
    { apiKeyEnv: 'not a valid name' }, { caFile: 'missing.pem' },
  ]) {
    assert.throws(() => load({ url, ...extra }), { code: 'service-unavailable' })
  }
  assert.throws(() => load({ url }, { url }), { code: 'service-unavailable' })
  assert.throws(() => readConfig({ DSH_ASR_CONFIG: './config.json' }), { code: 'service-unavailable' })
  assert.equal(load({ url: 'http://[::1]:8080/transcribe' }).endpoints[0].url.hostname, '[::1]')
})

test('configuration failure does not reveal keys, paths, or server details', t => {
  const { load, key } = fixture(t)
  writeFileSync(key, 'sensitive\r\nvalue')
  for (const settings of [{ apiKeyFile: 'test.key' }, { apiKeyFile: 'missing' }, { apiKeyEnv: 'MISSING' }]) {
    assert.throws(() => load({ url, ...settings }), error => {
      assert.equal(error.code, 'api-key-invalid')
      assert.doesNotMatch(error.message, /sensitive|test\.key|missing|example\.org|\.cache/i)
      return true
    })
  }
})

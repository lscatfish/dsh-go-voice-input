import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import test from 'node:test'
import { recognize } from '../src/request.js'
import { wave } from './wave.js'

// Exercise actual HTTP requests without access to the Internet or user configuration.
async function mock(t, handler) {
  const calls = []
  const server = createServer(async (req, res) => {
    const parts = []
    for await (const part of req) parts.push(part)
    calls.push({ method: req.method, path: req.url, headers: req.headers, body: Buffer.concat(parts) })
    handler(req, res)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    const done = new Promise(resolve => server.close(resolve))
    server.closeAllConnections()
    await done
  })
  const url = 'http://127.0.0.1:' + server.address().port + '/v1/audio/transcriptions'
  return { calls, endpoint: { url: new URL(url), connectMs: 5000 } }
}

function reply(req, res) {
  res.setHeader('X-ASR-Ms', '213')
  res.end(JSON.stringify({ text: '你好，DSH。' }))
}

const audio = wave()
const signal = new AbortController().signal

test('posts a mono WAV and the requested model as a multipart transcription', async t => {
  const server = await mock(t, reply)
  const result = await recognize(audio, { model: 'demo', endpoints: [server.endpoint] }, signal)
  assert.equal(result.text, '你好，DSH。')
  const [request] = server.calls
  assert.equal(request.method, 'POST')
  assert.equal(request.path, '/v1/audio/transcriptions')
  assert.equal(request.headers.authorization, undefined)
  const form = await new Response(request.body, { headers: request.headers }).formData()
  assert.equal(form.get('model'), 'demo')
  assert.equal(form.get('response_format'), 'json')
  assert.equal(form.get('file').type, 'audio/wav')
  assert.deepEqual(Buffer.from(await form.get('file').arrayBuffer()), audio)
})

test('a single fallback reuses the body but sends its own credentials', async t => {
  let status
  const first = await mock(t, (req, res) => {
    if (!status) req.socket.destroy()
    else res.writeHead(status).end()
  })
  const second = await mock(t, reply)
  const config = { model: 'demo', endpoints: [
    { ...first.endpoint, key: 'mock-primary' }, { ...second.endpoint, key: 'mock-backup' },
  ] }
  for (status of [0, 502, 503, 504]) {
    const before = second.calls.length
    const result = await recognize(audio, config, signal)
    assert.equal(result.text, '你好，DSH。')
    assert.equal(second.calls.length, before + 1)
    assert.equal(first.calls.at(-1).headers.authorization, 'Bearer ' + config.endpoints[0].key)
    assert.equal(second.calls.at(-1).headers.authorization, 'Bearer ' + config.endpoints[1].key)
    assert.deepEqual(first.calls.at(-1).body, second.calls.at(-1).body)
  }
})

test('rejects redirects, refusals and malformed responses without resending or exposing details', async t => {
  const other = await mock(t, reply)
  let status
  const first = await mock(t, (req, res) => {
    res.writeHead(status, { Location: other.endpoint.url.href }).end('private-response')
  })
  const config = { model: 'demo', endpoints: [first.endpoint, other.endpoint] }
  for (const [httpStatus, code] of [[307, 'service-error'], [400, 'invalid-audio'], [401, 'api-key-invalid'],
    [403, 'api-key-invalid'], [413, 'invalid-audio'], [429, 'rate-limited'], [500, 'service-error'], [200, 'service-error']]) {
    status = httpStatus
    await assert.rejects(recognize(audio, config, signal), error => {
      assert.equal(error.code, code)
      assert.doesNotMatch(error.message, /private-response|127\.0\.0\.1/)
      return true
    })
  }
  assert.equal(other.calls.length, 0)
})

test('silence is valid, missing text and oversized bodies are rejected', async t => {
  let body = '{"text":""}'
  const server = await mock(t, (req, res) => res.end(body))
  const config = { model: 'demo', endpoints: [server.endpoint] }
  assert.equal((await recognize(audio, config, signal)).text, '')
  for (body of ['{}', 'x'.repeat(1024 * 1024 + 1)]) {
    await assert.rejects(recognize(audio, config, signal), { code: 'service-error' })
  }
})

test('cancellation before or during transcription cannot start a fallback', async t => {
  const controller = new AbortController()
  const first = await mock(t, () => controller.abort())
  const second = await mock(t, reply)
  const config = { model: 'demo', endpoints: [first.endpoint, second.endpoint] }
  await assert.rejects(recognize(audio, config, controller.signal), { name: 'AbortError' })
  await assert.rejects(recognize(audio, config, controller.signal), { name: 'AbortError' })
  assert.equal(first.calls.length, 1)
  assert.equal(second.calls.length, 0)
})

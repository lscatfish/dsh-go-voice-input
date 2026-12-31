import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { AsrError } from './error.js'

const gatewayErrors = new Set([502, 503, 504])
const networkErrors = new Set([
  'ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH',
  'ENETUNREACH', 'ENETDOWN', 'EPIPE', 'ETIMEDOUT',
])
const failureCodes = new Map([
  [400, 'invalid-audio'], [401, 'api-key-invalid'], [403, 'api-key-invalid'],
  [408, 'timeout'], [413, 'invalid-audio'], [415, 'invalid-audio'], [422, 'invalid-audio'],
  [429, 'rate-limited'], [502, 'service-unavailable'], [503, 'service-unavailable'], [504, 'timeout'],
])

async function multipart(audio, model) {
  const form = new FormData()
  form.set('model', model)
  form.set('response_format', 'json')
  form.set('file', new Blob([audio], { type: 'audio/wav' }), 'speech.wav')
  const encoded = new Response(form)
  return { type: encoded.headers.get('content-type'), bytes: Buffer.from(await encoded.arrayBuffer()) }
}

// The config loader admits plain HTTP only on a loopback IP. Neither transport follows redirects.
async function post(endpoint, body, signal) {
  const secure = endpoint.url.protocol === 'https:'
  const request = secure ? httpsRequest : httpRequest
  const response = await new Promise((resolve, reject) => {
    const req = request(endpoint.url, {
      method: 'POST', agent: false, signal,
      ...(secure && { ca: endpoint.ca, minVersion: 'TLSv1.2', rejectUnauthorized: true }),
      headers: {
        ...(endpoint.key && { Authorization: 'Bearer ' + endpoint.key }),
        'Content-Type': body.type, 'Content-Length': body.bytes.length, Accept: 'application/json',
      },
    }, resolve)
    const timer = setTimeout(() => {
      req.destroy(Object.assign(new Error('Connection timed out'), { code: 'ETIMEDOUT' }))
    }, endpoint.connectMs)
    req.once('socket', socket => socket.once(secure ? 'secureConnect' : 'connect', () => clearTimeout(timer)))
    req.once('close', () => clearTimeout(timer))
    req.once('error', reject)
    req.end(body.bytes)
  })

  const status = response.statusCode
  if (status !== 200) {
    response.destroy()
    return { status }
  }
  const chunks = []
  let size = 0
  for await (const chunk of response) {
    size += chunk.length
    if (size > 1024 * 1024) throw new AsrError('service-error', 'ASR response is too large.')
    chunks.push(chunk)
  }
  return { status, body: Buffer.concat(chunks).toString('utf8'), ms: response.headers['x-asr-ms'] }
}

function transcript(result, started) {
  let data
  try {
    data = JSON.parse(result.body)
  } catch {
    throw new AsrError('service-error', 'ASR returned invalid JSON.')
  }
  if (typeof data?.text !== 'string') {
    throw new AsrError('service-error', 'ASR response is missing a text string.')
  }
  const ms = /^\d+$/.test(result.ms) ? Number(result.ms) : NaN
  return {
    text: data.text,
    inferenceSeconds: (Number.isSafeInteger(ms) ? ms : performance.now() - started) / 1000,
  }
}

export async function recognize(audio, { model, endpoints }, signal) {
  signal.throwIfAborted()
  const body = await multipart(audio, model)
  const deadline = AbortSignal.timeout(180_000)
  const active = AbortSignal.any([signal, deadline])
  for (const [index, endpoint] of endpoints.entries()) {
    signal.throwIfAborted()
    const started = performance.now()
    let result
    try {
      result = await post(endpoint, body, active)
    } catch (error) {
      signal.throwIfAborted()
      if (deadline.aborted) throw new AsrError('timeout', 'ASR request timed out.')
      if (error instanceof AsrError) throw error
      if (index + 1 < endpoints.length && networkErrors.has(error.code)) continue
      if (error.code === 'ETIMEDOUT') throw new AsrError('timeout', 'ASR connection timed out.')
      throw new AsrError('service-unavailable', 'Check the ASR service, network and TLS certificate.')
    }
    signal.throwIfAborted()
    if (result.status === 200) return transcript(result, started)
    if (gatewayErrors.has(result.status) && index + 1 < endpoints.length) continue
    throw new AsrError(failureCodes.get(result.status) ?? 'service-error',
      'ASR request failed with HTTP ' + result.status)
  }
  throw new AsrError('service-unavailable', 'No ASR endpoint configured.')
}

import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import { localClient } from '../src/local-client.js'

function setup(t) {
  const handlers = {}
  const host = { on(name, fn) { handlers[name] = fn } }
  const client = localClient(host, (server, port, stream) => server === 9000 && port === 9001 && stream > 9001)
  t.after(() => client.dispose())
  function socket(remotePort, address = '127.0.0.1') {
    return Object.assign(new EventEmitter(), {
      localPort: 9000, remotePort, localAddress: '127.0.0.1', remoteAddress: address,
    })
  }
  function stream(port) {
    const conn = socket(port)
    handlers['webserver/upgrade']({ url: '/dsh-go/v1/stream' }, conn, null, null, () => {})
    return conn
  }
  function invoke(connection, url = '/dsh-go/v1/invoke') {
    const req = { socket: connection, method: 'POST', url }
    return handlers['webserver/request'](req, {}, async () => {
      await Promise.resolve()
      return client.owner()
    })
  }
  return { client, socket, stream, invoke }
}

test('only the local request paired to its live app stream can record', async t => {
  const { client, socket, stream, invoke } = setup(t)
  assert.equal(client.owner(), undefined)
  assert.equal(await invoke(socket(9001)), undefined)
  const conn = stream(9002)
  const [accepted, elsewhere, other, unrelated] = await Promise.all([
    invoke(socket(9001)), invoke(socket(9001, '::1')), invoke(socket(9010)), invoke(socket(9001), '/'),
  ])
  assert.ok(accepted)
  for (const result of [elsewhere, other, unrelated]) assert.equal(result, undefined)
  assert.equal(await invoke(socket(9001, '::ffff:127.0.0.1')), accepted)
  conn.emit('close')
  assert.ok(accepted.signal.aborted)
  assert.equal(await invoke(socket(9001)), undefined)
})

test('ambiguous connections fail closed and unloading stops the owner', async t => {
  const { client, socket, stream, invoke } = setup(t)
  const first = stream(9002)
  const second = stream(9003)
  assert.equal(await invoke(socket(9001)), undefined)
  second.emit('close')
  const owner = await invoke(socket(9001))
  client.dispose()
  assert.ok(owner.signal.aborted)
  assert.equal(first.listenerCount('close'), 0)
})

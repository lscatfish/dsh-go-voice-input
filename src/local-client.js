import { AsyncLocalStorage } from 'node:async_hooks'
import { recorderModule } from './recorder.js'

const loopback = ip => ip === '127.0.0.1' || ip === '::ffff:127.0.0.1'
const local = socket => socket && !socket.destroyed && loopback(socket.remoteAddress) && loopback(socket.localAddress)
const path = request => request.url?.split('?', 1)[0]

// The bridge's action event has no client identity. Carry only the two
// loopback ports through dispatch. Leave headers, bodies and WS frames alone.
export function localClient(host, check = (...ports) => recorderModule().localClick(...ports)) {
  const taps = new AsyncLocalStorage()
  const streams = new Set()
  host.on('webserver/request', (req, _res, next) => {
    if (req.method !== 'POST' || path(req) !== '/dsh-go/v1/invoke' || !local(req.socket)) return next()
    return taps.run({ host: req.socket.localPort, client: req.socket.remotePort }, next)
  })
  host.on('webserver/upgrade', (req, socket, _head, _peer, next) => {
    if (path(req) !== '/dsh-go/v1/stream' || !local(socket)) return next()
    const controller = new AbortController()
    const entry = {
      host: socket.localPort, client: socket.remotePort, signal: controller.signal,
      close() {
        streams.delete(entry)
        socket.off('close', entry.close)
        controller.abort()
      },
    }
    streams.add(entry)
    socket.once('close', entry.close)
    return next()
  })
  return {
    owner() {
      const tap = taps.getStore()
      if (!tap) return
      let owner
      for (const item of streams) {
        if (item.host !== tap.host || !check(tap.host, tap.client, item.client)) continue
        // A second matching stream would make disconnect ownership ambiguous.
        if (owner) return
        owner = item
      }
      return owner
    },
    dispose() {
      for (const item of streams) item.close()
      taps.disable()
    },
  }
}

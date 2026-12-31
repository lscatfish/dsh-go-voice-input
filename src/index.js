import { createDictation } from './dictation.js'
import { localClient } from './local-client.js'

export const name = 'dsh-go-voice-input'

export function apply(ctx) {
  ctx.inject(['dshGo'], host => {
    const client = localClient(host)
    const action = createDictation({ owner: client.owner })
    host.effect(() => () => {
      action.dispose()
      client.dispose()
    }, 'dsh-go-voice-input: cancel recording')
    host.dshGo.on('dictate', action.invoke)
    if (typeof host.dshGo.dock === 'function') host.dshGo.dock('dictation', action.dock)
  })
}

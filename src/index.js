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
    // DSH Go releases the tap's socket hold after each invocation. Keep a
    // live subscription so the verified owner survives between taps. Empty
    // strip data takes no visible row and contains no audio or draft text.
    host.dshGo.strip('voice-session', (_scope, emit) => {
      emit({ text: '' })
      return () => {}
    })
    host.dshGo.on('dictate', action.invoke)
  })
}

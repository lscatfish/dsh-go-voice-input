import { createDictation } from './dictation.js'

export const name = 'dsh-go-voice-input'

export function apply(ctx) {
  ctx.inject(['dshGo'], host => {
    const action = createDictation()
    host.effect(() => action.dispose, 'dsh-go-voice-input: cancel recording')
    host.dshGo.on('dictate', action.invoke)
    if (typeof host.dshGo.dock === 'function') host.dshGo.dock('dictation', action.dock)
  })
}

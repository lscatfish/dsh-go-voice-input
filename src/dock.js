// DSH Go renders the view itself. The live feed carries only presentation
// data. Neither recognition text, PCM, keys nor endpoints go into the feed.
export const view = {
  v: 1, type: 'stack',
  children: [
    { type: 'text', text: { $: 'data.line' } },
    { type: 'actions', items: { $: 'data.buttons' } },
  ],
}

export function scopeKey(scope) {
  return JSON.stringify([scope.backend ?? 'dsh', scope.sessionId ?? null])
}

const blocks = '▁▂▃▄▅▆▇█'
export function levelBar(peak) {
  const amplitude = Math.min(1, Math.max(0, peak) / 19000)
  return blocks[Math.round(7 * Math.sqrt(amplitude))]
}

export function content(run, zh) {
  const t = (cn, en) => zh ? cn : en
  if (!run) {
    return {
      line: t('点开始后按 F8 录音 · 最长 40 秒', 'Click Start, then press F8 · Up to 40 s'),
      buttons: [{ label: t('开始', 'Start'), action: 'start', icon: 'mic', style: 'primary' }],
    }
  }
  const cmd = id => ({ id, args: { take: run.id } })
  const buttons = [{ label: t('取消', 'Cancel'), action: cmd('cancel'), icon: 'remove', style: 'plain' }]
  let line
  if (run.phase === 'armed') {
    line = t('**请在本机按 F8 开始录音**', '**Press F8 on this PC to record**') + ' · ' + Math.ceil(run.ms / 1000) + ' s'
  } else if (run.phase === 'recording') {
    const time = '00:' + String(Math.floor(run.ms / 1000)).padStart(2, '0')
    line = t('**录音中**', '**Recording**') + '  ' + time + '  ' + run.bars
    buttons.push({ label: t('完成并转写', 'Transcribe'), action: cmd('finish'), icon: 'stop', style: 'primary' })
  } else {
    line = t('**正在转写** · 结果将填入草稿', '**Transcribing** · Text goes into the draft')
  }
  return { line, buttons }
}

export function createDock(current) {
  const listeners = new Set()
  function send(listener) {
    const run = current()
    listener.emit(content(run?.scope === listener.scope ? run : null, listener.zh))
  }
  return {
    view,
    data(scope, emit, caps) {
      const listener = { scope: scopeKey(scope), emit, zh: /^zh/i.test(caps?.locale ?? '') }
      listeners.add(listener)
      send(listener)
      return () => listeners.delete(listener)
    },
    update(scope) {
      for (const listener of listeners) {
        if (listener.scope !== scope) continue
        try { send(listener) } catch { listeners.delete(listener) }
      }
    },
    clear() { listeners.clear() },
  }
}

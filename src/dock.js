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

export function content(run, zh, notice) {
  const t = (cn, en) => zh ? cn : en
  if (!run) {
    return {
      line: notice ? t(...notice) : t('点击开始说话，再点结束转写', 'Click Start to talk, then Stop to transcribe'),
      buttons: [{ label: t('开始', 'Start'), action: 'start', icon: 'mic', style: 'primary' }],
    }
  }
  const cmd = id => ({ id, args: { take: run.id } })
  const cancel = { label: t('取消', 'Cancel'), action: cmd('cancel'), icon: 'remove', style: 'plain' }
  if (run.phase === 'transcribing') {
    return { line: t('**正在转写**', '**Transcribing**'), buttons: [cancel] }
  }
  if (run.phase === 'ready') {
    return {
      line: t('**转写完成**', '**Transcript ready**'),
      buttons: [{ label: t('填入草稿', 'Insert'), action: cmd('insert'), icon: 'mic', style: 'primary' }, cancel],
    }
  }
  const line = run.phase === 'full'
    ? t('录音已满，点结束转写', 'Recording full. Click Stop to transcribe')
    : t('**录音中**', '**Recording**') + '  ' + run.bars
  return {
    line,
    buttons: [{ label: t('结束', 'Stop'), action: cmd('finish'), icon: 'stop', style: 'primary' }, cancel],
  }
}

export function createDock(current) {
  const listeners = new Set()
  let notice
  function send(listener) {
    const run = current()
    listener.emit(content(run?.scope === listener.scope ? run : null, listener.zh,
      notice?.scope === listener.scope ? notice.text : undefined))
  }
  return {
    view,
    data(scope, emit, caps) {
      const listener = { scope: scopeKey(scope), emit, zh: /^zh/i.test(caps?.locale ?? '') }
      listeners.add(listener)
      send(listener)
      return () => listeners.delete(listener)
    },
    update(scope, text) {
      notice = text ? { scope, text } : undefined
      for (const listener of listeners) {
        if (listener.scope !== scope) continue
        try { send(listener) } catch { listeners.delete(listener) }
      }
    },
    clear() { listeners.clear() },
  }
}

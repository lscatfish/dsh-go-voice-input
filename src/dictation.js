import { randomUUID } from 'node:crypto'
import { readConfig } from './config.js'
import { createDock, levelBar, scopeKey } from './dock.js'
import { openRecorder, readClip } from './recorder.js'
import { recognize } from './request.js'

const messages = {
  busy: ['已有录音或转写任务', 'Dictation is already running'],
  config: ['请在 Windows 主机配置 ASR 地址和密钥', 'Check the ASR settings on Windows'],
  recorder: ['录音失败，请检查麦克风和插件安装', 'Check the microphone and installation'],
  platform: ['需要 Windows x64 本机引擎', 'Requires a Windows x64 Host'],
  focus: ['请保持本机 DSH Go 窗口在前台', 'Keep DSH Go in front on the Windows PC'],
  approval: ['未按 F8，已取消录音', 'No F8 confirmation. Cancelled.'],
  short: ['录音太短，请重试', 'Recording too short. Try again.'],
  empty: ['未识别到语音', 'No speech detected'],
  long: ['超过单次 2,000 字的回填限制，请分段录音', 'Over 2,000 characters. Use shorter clips'],
  timeout: ['转写超时，请缩短录音', 'Timed out. Try a shorter recording'],
  'api-key-invalid': ['请检查转写服务密钥', 'Check the transcription API key'],
  'rate-limited': ['服务繁忙，请稍后重试', 'ASR busy. Please try again'],
  failed: ['转写失败，请检查网络和 ASR 服务', 'Check the network and ASR service'],
}

export function createDictation({ configure = readConfig, open = openRecorder, transcribe = recognize } = {}) {
  let current
  let disposed = false
  const ui = createDock(() => current)

  function invoke(scope, event) {
    const zh = /^zh/i.test(event?.locale ?? '')
    const toast = key => ({ type: 'toast', text: messages[key][zh ? 0 : 1] })
    if (disposed) return []
    if (current) return toast('busy')
    let config
    try { config = configure() } catch { return toast('config') }
    const key = scopeKey(scope)
    return {
      pending: { label: zh ? '按 F8 开始或结束录音' : 'F8 start / stop', timeoutMs: 60000 },
      async result(caller) {
        if (disposed || caller.aborted) return []
        if (current) return toast('busy')
        const run = {
          id: randomUUID(), scope: key, cancel: new AbortController(),
          phase: 'armed', ms: 10000, bars: '▁'.repeat(16),
        }
        current = run
        const timeout = AbortSignal.timeout(58000)
        const signal = AbortSignal.any([caller, run.cancel.signal, timeout])
        let next = 0
        let audio
        try {
          // Only this pending invocation can return the transcript. Additional
          // taps control this take without ever receiving its text.
          audio = await readClip(open, run, signal, frame => {
            const now = performance.now()
            if (frame.phase === run.phase && now < next) return
            run.phase = frame.phase
            run.ms = frame.ms
            if (frame.phase === 'recording') run.bars = run.bars.slice(1) + levelBar(frame.peak)
            next = now + (frame.phase === 'armed' ? 1000 : 250)
            ui.update(key)
          })
          signal.throwIfAborted()
          run.phase = 'transcribing'
          ui.update(key)
          const result = await transcribe(audio, config, signal)
          signal.throwIfAborted()
          if (!result.text.trim()) return toast('empty')
          if (Array.from(result.text).length > 2000) return toast('long')
          return { type: 'insert', text: result.text }
        } catch (error) {
          if (caller.aborted || run.cancel.signal.aborted) return []
          if (timeout.aborted) return toast('timeout')
          return toast(Object.hasOwn(messages, error?.code) ? error.code : 'failed')
        } finally {
          if (audio) audio.fill(0)
          current = undefined
          ui.update(key)
        }
      },
    }
  }

  // Ignore delayed clicks from a previous take and other conversations.
  function control(scope, event) {
    const run = current
    if (!run || run.scope !== scopeKey(scope) || run.id !== event.value?.take) return []
    if (event.action === 'cancel') run.cancel.abort()
    if (event.action === 'finish' && run.phase === 'recording') run.finish?.()
    return []
  }

  return {
    invoke,
    dock: { view: ui.view, data: ui.data, actions: { start: invoke, finish: control, cancel: control } },
    dispose() {
      disposed = true
      current?.cancel.abort()
      ui.clear()
    },
  }
}

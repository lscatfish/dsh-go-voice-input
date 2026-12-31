import { randomUUID } from 'node:crypto'
import { readConfig } from './config.js'
import { createDock, levelBar, scopeKey } from './dock.js'
import { capture, openRecorder } from './recorder.js'
import { recognize } from './request.js'

const messages = {
  busy: ['已有录音或转写任务', 'Dictation is already running'],
  config: ['请在 Windows 主机配置 ASR 地址和密钥', 'Check the ASR settings on Windows'],
  recorder: ['录音失败，请检查麦克风和插件安装', 'Check the microphone and installation'],
  platform: ['需要 Windows x64 本机引擎', 'Requires a Windows x64 Host'],
  focus: ['请保持本机 DSH Go 窗口在前台', 'Keep DSH Go in front on the Windows PC'],
  local: ['请在本机 DSH Go 窗口点击语音按钮', 'Click Voice in the local DSH Go window'],
  short: ['录音太短，请重试', 'Recording too short. Try again.'],
  empty: ['未识别到语音', 'No speech detected'],
  timeout: ['转写超时，请缩短录音', 'Timed out. Try a shorter recording'],
  'api-key-invalid': ['请检查转写服务密钥', 'Check the transcription API key'],
  'rate-limited': ['服务繁忙，请稍后重试', 'ASR busy. Please try again'],
  failed: ['转写失败，请检查网络和 ASR 服务', 'Check the network and ASR service'],
}

// The Host accepts four insert effects per tap, each up to 2,000 code points.
function insertBatch(run) {
  const effects = []
  while (run.offset < run.text.length && effects.length < 4) {
    const chunk = run.text.slice(run.offset, run.offset + 2000)
    effects.push({ type: 'insert', text: chunk.join('') })
    run.offset += chunk.length
  }
  return effects
}

export function createDictation({
  owner, configure = readConfig, open = openRecorder, transcribe = recognize, handoffMs = 55000,
} = {}) {
  let current
  let disposed = false
  const ui = createDock(() => current)
  const reason = error => Object.hasOwn(messages, error?.code) ? error.code : 'failed'

  function clear(run, notice) {
    if (current !== run) return
    current = undefined
    run.cancel.abort()
    run.audio?.fill(0)
    run.audio = run.text = run.finish = undefined
    ui.update(run.scope, notice)
  }

  function start(key, client, event, toast) {
    let config
    try { config = configure() } catch { return toast('config') }
    const cancel = new AbortController()
    const signal = AbortSignal.any([cancel.signal, client.signal, ...(event.signal ? [event.signal] : [])])
    if (signal.aborted) return []
    const run = {
      id: randomUUID(), scope: key, client, config, cancel, signal,
      phase: 'recording', bars: '▁'.repeat(16),
    }
    current = run
    signal.addEventListener('abort', () => clear(run), { once: true })
    let next = 0
    try {
      run.finish = capture(open, signal, frame => {
        if (frame.phase === 'full') {
          // Stop the device at the memory ceiling. Still wait for Stop before upload.
          run.audio = run.finish()
          run.phase = 'full'
        } else {
          const now = performance.now()
          if (now < next) return
          next = now + 250
          run.bars = run.bars.slice(1) + levelBar(frame.peak)
        }
        ui.update(key)
      }, error => clear(run, messages[reason(error)]))
    } catch (error) {
      clear(run)
      return toast(reason(error))
    }
    ui.update(key)
    return []
  }

  function insert(run) {
    const batch = insertBatch(run)
    if (run.offset === run.text.length) clear(run)
    else {
      run.phase = 'ready'
      run.id = randomUUID()
      ui.update(run.scope)
    }
    return batch
  }

  async function recognizeTake(run) {
    try {
      const result = await transcribe(run.audio, run.config, run.signal)
      if (run.signal.aborted) return
      if (!result.text.trim()) return 'empty'
      run.text = Array.from(result.text)
      run.offset = 0
    } catch (error) {
      return reason(error)
    } finally {
      run.audio?.fill(0)
      run.audio = undefined
    }
  }

  function finish(run, event, zh, toast) {
    try {
      // Closing the mic belongs to the stop click, even if the bridge later
      // fails to return its pending acknowledgement.
      run.audio ??= run.finish()
    } catch (error) {
      clear(run)
      return toast(reason(error))
    }
    run.finish = undefined
    run.phase = 'transcribing'
    ui.update(run.scope)
    const abort = () => clear(run)
    event.signal?.addEventListener('abort', abort, { once: true })
    return {
      pending: { label: zh ? '正在转写' : 'Transcribing', timeoutMs: 60000 },
      async result(caller) {
        if (current !== run || caller.aborted) {
          clear(run)
          return []
        }
        caller.addEventListener('abort', abort, { once: true })
        let timer
        try {
          const work = recognizeTake(run)
          const handoff = new Promise(resolve => {
            timer = setTimeout(() => resolve('handoff'), handoffMs)
          })
          const outcome = await Promise.race([work, handoff])
          if (current !== run) return []
          if (outcome === 'handoff') {
            // The stream must settle within 60 s. A slow ASR may keep working
            // locally and offer the transcript on a new tap in this same chat.
            work.then(error => {
              if (current !== run) return
              if (error) return clear(run, messages[error])
              run.phase = 'ready'
              ui.update(run.scope)
            })
            return []
          }
          if (outcome) {
            clear(run)
            return toast(outcome)
          }
          return insert(run)
        } finally {
          clearTimeout(timer)
          caller.removeEventListener('abort', abort)
          event.signal?.removeEventListener('abort', abort)
        }
      },
    }
  }

  function invoke(scope, event) {
    if (disposed || event.signal?.aborted) return []
    const zh = /^zh/i.test(event.locale ?? '')
    const toast = key => ({ type: 'toast', text: messages[key][zh ? 0 : 1] })
    const key = scopeKey(scope)
    const action = event.action ?? 'toggle'
    const run = current
    if (action !== 'toggle' && action !== 'start'
      && (!run || run.scope !== key || run.id !== event.value?.take)) return []
    if (run && (action === 'start' || run.scope !== key)) return toast('busy')
    let client
    try { client = owner() } catch (error) { return toast(reason(error)) }
    if (!client || client.signal.aborted || (run && run.client !== client)) return toast('local')
    if (!run) return start(key, client, event, toast)
    if (action === 'cancel') {
      clear(run)
      return []
    }
    if (run.phase === 'ready' && (action === 'toggle' || action === 'insert')) return insert(run)
    if ((run.phase === 'recording' || run.phase === 'full') && (action === 'toggle' || action === 'finish')) {
      return finish(run, event, zh, toast)
    }
    return toast('busy')
  }

  return {
    invoke,
    dock: { view: ui.view, data: ui.data, actions: { start: invoke, finish: invoke, cancel: invoke, insert: invoke } },
    dispose() {
      disposed = true
      if (current) clear(current)
      ui.clear()
    },
  }
}

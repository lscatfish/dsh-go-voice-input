import { readConfig } from './config.js'
import { capture, openRecorder } from './recorder.js'
import { recognize } from './request.js'

const messages = {
  waiting: ['还在转写，稍后再点「语音」填入草稿', 'Still transcribing. Click Voice later to insert.'],
  more: ['还有文字，再点「语音」继续填入', 'Click Voice again to insert more.'],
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

const scopeKey = scope => JSON.stringify([scope.backend ?? 'dsh', scope.sessionId ?? null])
const levels = '▁▂▃▄▅▆▇█'
const pad = n => String(n).padStart(2, '0')

function status(run, zh) {
  if (!run) return { text: '' }
  if (run.phase === 'full') return { text: zh ? '录音已满，点「语音」转写' : 'Full · Tap Voice to send', tone: 'warn' }
  if (run.phase === 'transcribing') return { text: zh ? '正在转写…' : 'Transcribing…', tone: 'info' }
  if (run.phase === 'ready') return { text: zh ? '转写完成，点「语音」填入' : 'Ready · Tap Voice', tone: 'good' }
  const seconds = Math.floor((performance.now() - run.started) / 1000)
  const time = pad(Math.floor(seconds / 60)) + ':' + pad(seconds % 60)
  const label = zh ? '录音中' : 'REC'
  return { text: label + ' ' + time + '  ' + run.bars.split('').join(' '), icon: 'mic', tone: 'info' }
}

// The Host accepts four insert effects per tap, each up to 2,000 code points.
function insertBatch(run) {
  const effects = []
  const limit = run.text.length - run.offset > 8000 ? 3 : 4
  while (run.offset < run.text.length && effects.length < limit) {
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
  let failure
  const listeners = new Set()
  function update(key) {
    for (const listener of listeners) {
      if (listener.key !== key) continue
      try { listener.send() } catch { listeners.delete(listener) }
    }
  }
  const reason = error => Object.hasOwn(messages, error?.code) ? error.code : 'failed'

  function clear(run, error) {
    if (current !== run) return
    current = undefined
    run.cancel.abort()
    run.audio?.fill(0)
    run.audio = run.text = run.finish = undefined
    if (error) failure = { scope: run.scope, client: run.client, error }
    update(run.scope)
  }

  function start(key, client, event, toast) {
    let config
    try { config = configure() } catch { return toast('config') }
    const cancel = new AbortController()
    const signal = AbortSignal.any([cancel.signal, client.signal, ...(event.signal ? [event.signal] : [])])
    if (signal.aborted) return []
    const run = {
      scope: key, client, config, cancel, signal,
      phase: 'recording', bars: levels[0].repeat(7), sum: 0, samples: 0,
    }
    current = run
    signal.addEventListener('abort', () => clear(run), { once: true })
    try {
      run.finish = capture(open, signal, frame => {
        if (frame.phase === 'full') {
          // Stop the device at the memory ceiling. Still wait for Stop before upload.
          run.audio = run.finish()
          run.phase = 'full'
        } else {
          // Average the recorder's peak envelope over each 250 ms interval.
          // A single loud consonant shouldn't pin the entire meter at maximum.
          run.sum += frame.peak || 0
          run.samples++
          const now = performance.now()
          if (now - run.lastFrame < 250) return
          run.lastFrame = now
          const level = Math.min(7, Math.round(Math.sqrt(run.sum / run.samples / 28000) * 7))
          run.bars = run.bars.slice(1) + levels[level]
          run.sum = run.samples = 0
        }
        update(key)
      }, error => clear(run, reason(error)))
    } catch (error) {
      clear(run)
      return toast(reason(error))
    }
    run.started = run.lastFrame = performance.now()
    update(key)
    return []
  }

  function insert(run, toast) {
    const batch = insertBatch(run)
    if (run.offset === run.text.length) clear(run)
    else {
      run.phase = 'ready'
      update(run.scope)
      batch.push(toast('more'))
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
    update(run.scope)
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
              if (error) return clear(run, error)
              run.phase = 'ready'
              update(run.scope)
            })
            return toast('waiting')
          }
          if (outcome) {
            clear(run)
            return toast(outcome)
          }
          return insert(run, toast)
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
    const run = current
    if (run && run.scope !== key) return toast('busy')
    let client
    try { client = owner() } catch (error) { return toast(reason(error)) }
    if (!client || client.signal.aborted || (run && run.client !== client)) return toast('local')
    if (!run) {
      const previous = failure
      failure = undefined
      if (previous?.scope === key && previous.client === client) return toast(previous.error)
      return start(key, client, event, toast)
    }
    if (run.phase === 'ready') return insert(run, toast)
    if (run.phase === 'recording' || run.phase === 'full') return finish(run, event, zh, toast)
    return toast('waiting')
  }

  return {
    invoke,
    subscribe(scope, emit, caps) {
      const key = scopeKey(scope)
      const zh = /^zh/i.test(caps?.locale ?? '')
      const listener = { key, send: () => emit(status(current?.scope === key ? current : null, zh)) }
      listener.send()
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    dispose() {
      disposed = true
      if (current) clear(current)
      listeners.clear()
      failure = undefined
    },
  }
}

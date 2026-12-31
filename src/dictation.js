import { readConfig } from './config.js'
import { capture, validateRecording } from './recorder.js'
import { recognize } from './request.js'
import { AsrError } from './error.js'

const messages = {
  busy: ['已有录音或转写任务', 'Dictation is already running'],
  config: ['请在 Windows 主机配置 ASR 地址和密钥', 'Check the ASR settings on Windows'],
  recorder: ['录音失败，请检查麦克风和权限', 'Check the microphone and permissions'],
  platform: ['需要 Windows x64 本机引擎', 'Requires a Windows x64 Host'],
  cancelled: ['已取消录音', 'Recording cancelled'],
  empty: ['未识别到语音', 'No speech detected'],
  long: ['超过单次 2,000 字的回填限制，请分段录音', 'Over 2,000 characters. Use shorter clips'],
  timeout: ['转写超时，请缩短录音', 'Timed out. Try a shorter recording'],
  'api-key-invalid': ['请检查转写服务密钥', 'Check the transcription API key'],
  'rate-limited': ['服务繁忙，请稍后重试', 'ASR busy. Please try again'],
  failed: ['转写失败，请检查网络和 ASR 服务', 'Check the network and ASR service'],
}

export function createDictation({ configure = readConfig, record = capture, transcribe = recognize } = {}) {
  const lifetime = new AbortController()
  let busy = false
  function invoke(_scope, event) {
    const zh = /^zh/i.test(event?.locale ?? '')
    const toast = key => ({ type: 'toast', text: messages[key][zh ? 0 : 1] })
    if (busy) return toast('busy')
    let config
    try { config = configure() } catch { return toast('config') }
    return {
      pending: { label: zh ? '录音与转写' : 'Dictation', timeoutMs: 60000 },
      async result(caller) {
        if (busy) return toast('busy')
        busy = true
        const timeout = AbortSignal.timeout(58000)
        const signal = AbortSignal.any([caller, lifetime.signal, timeout])
        try {
          signal.throwIfAborted()
          const audio = await record(signal, zh)
          signal.throwIfAborted()
          if (audio === null) return toast('cancelled')
          const result = await transcribe(validateRecording(audio), config, signal)
          signal.throwIfAborted()
          if (!result.text.trim()) return toast('empty')
          if (Array.from(result.text).length > 2000) return toast('long')
          return { type: 'insert', text: result.text }
        } catch (error) {
          if (caller.aborted || lifetime.signal.aborted) return []
          if (timeout.aborted) return toast('timeout')
          return toast(error instanceof AsrError && Object.hasOwn(messages, error.code) ? error.code : 'failed')
        } finally {
          busy = false
        }
      },
    }
  }
  return { invoke, dispose: () => lifetime.abort() }
}

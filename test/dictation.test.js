import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { apply } from 'dsh-go-voice-input'
import { createDictation } from '../src/dictation.js'
import { AsrError } from '../src/error.js'
import { validateRecording } from '../src/recorder.js'
import { wave } from './wave.js'

const event = { locale: 'zh-CN' }
const signal = new AbortController().signal

const options = {
  configure: () => ({ model: 'example' }),
  record: async () => wave(),
  transcribe: async () => ({ text: '你好，DSH Go。' }),
}

test('the Host action matches the single composer capsule and requests no chat contents', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)))
  const [item] = pkg.dshGo.contributes['composer.actions']
  assert.equal(pkg.dshGo.wants, undefined)
  assert.deepEqual(item.backends, ['*'])
  let teardown, handler
  apply({
    inject(names, bind) {
      assert.deepEqual(names, ['dshGo'])
      bind({
        effect(fn) { teardown = fn() },
        dshGo: { on(id, action) {
          assert.equal(id, item.id)
          handler = action
        } },
      })
    },
  })
  assert.equal(typeof handler, 'function')
  teardown()
})

test('only an explicitly invoked recording returns a draft insertion', async () => {
  let captures = 0
  const action = createDictation({ ...options, record: async (abort, zh) => {
    captures++
    assert.ok(zh && !abort.aborted)
    return wave()
  } })
  const result = action.invoke({}, event)
  assert.equal(result.pending.timeoutMs, 60000)
  assert.equal(captures, 0)
  assert.deepEqual(await result.result(signal), { type: 'insert', text: '你好，DSH Go。' })
  assert.equal(captures, 1)
})

test('refusing the prompt or returning invalid audio never contacts ASR', async () => {
  let calls = 0
  for (const audio of [null, Buffer.alloc(0), Buffer.alloc(100)]) {
    const action = createDictation({ ...options, record: async () => audio,
      transcribe: () => { calls++ } })
    assert.equal((await action.invoke({}, event).result(signal)).type, 'toast')
  }
  assert.equal(calls, 0)
  const overlong = Buffer.alloc(44 + 41 * 32000)
  assert.throws(() => validateRecording(overlong), { code: 'recorder' })
})

test('configuration or transport failure cannot leak sensitive diagnostics', async () => {
  const error = () => { throw new AsrError('service-error', 'private-value') }
  const unavailable = createDictation({ ...options, configure: error })
  const network = createDictation({ ...options, transcribe: error })
  for (const effect of [unavailable.invoke({}, event), await network.invoke({}, event).result(signal)]) {
    assert.equal(effect.type, 'toast')
    assert.doesNotMatch(effect.text, /private-value/)
  }
})

test('disconnect, cancellation and unload stop outstanding work with no insert', async () => {
  for (const fromHost of [false, true]) {
    const controller = new AbortController()
    let running
    const action = createDictation({ ...options, record: async abort => {
      running = abort
      await new Promise(resolve => abort.addEventListener('abort', resolve, { once: true }))
      return wave()
    } })
    const outcome = action.invoke({}, event).result(controller.signal)
    assert.equal(action.invoke({}, event).type, 'toast')
    if (fromHost) action.dispose()
    else controller.abort()
    assert.ok(running.aborted)
    assert.deepEqual(await outcome, [])
  }
})

test('no blank or truncated draft is inserted', async () => {
  for (const [text, type] of [['  ', 'toast'], ['a'.repeat(2001), 'toast'], ['a'.repeat(2000), 'insert']]) {
    const action = createDictation({ ...options, transcribe: async () => ({ text }) })
    assert.equal((await action.invoke({}, event).result(signal)).type, type)
  }
})

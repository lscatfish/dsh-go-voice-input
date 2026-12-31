import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { apply } from 'dsh-go-voice-input'
import { createDictation } from '../src/dictation.js'
import { validateRecording } from '../src/recorder.js'
import { wave } from './wave.js'

const scope = { sessionId: 'demo', backend: 'dsh' }
const event = { locale: 'zh-CN' }

function setup(t, options = {}) {
  const seen = { opens: 0, closes: 0, posts: 0, changes: [] }
  const device = {
    poll: () => ({ phase: 'recording', peak: 17000 }),
    finish: wave,
    cancel: () => { seen.closes++ },
    ...options.device,
  }
  const client = new AbortController()
  const action = createDictation({
    owner: () => client,
    configure: () => ({ model: 'demo' }),
    open() { seen.opens++; return device },
    transcribe: async () => { seen.posts++; return { text: '你好，DSH Go。' } },
    ...options,
  })
  const unsubscribe = action.dock.data(scope, d => seen.changes.push(d), event)
  t.after(() => { unsubscribe(); action.dispose() })
  const last = () => seen.changes.at(-1)
  const tap = (id, target = scope, controls = last().buttons) => {
    const button = controls.find(b => (b.action?.id ?? b.action) === id)
    assert.ok(button, 'Button missing: ' + id)
    return action.dock.actions[id](target, { ...event, action: id, value: button.action.args })
  }
  const toggle = () => action.invoke(scope, event)
  return { seen, device, action, client, tap, last, toggle }
}

test('one capsule and one dock, no chat permissions or recording on load', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)))
  assert.equal(pkg.dshGo.wants, undefined)
  const { 'composer.actions': [item], 'composer.docks': [dock] } = pkg.dshGo.contributes
  assert.deepEqual(item.backends, ['*'])
  assert.deepEqual(dock.backends, ['*'])
  let teardown, start
  apply({
    inject(names, bind) {
      assert.deepEqual(names, ['dshGo'])
      bind({
        on() {},
        effect(fn) { teardown = fn() },
        dshGo: {
          on(id, fn) { assert.equal(id, item.id); start = fn },
          dock(id, def) {
            assert.equal(id, dock.id)
            assert.equal(def.actions.start, start)
            assert.equal(def.view.type, 'stack')
          },
        },
      })
    },
  })
  teardown()
  assert.deepEqual(start(scope, event), [])
})

test('one tap immediately records, the same button stops and inserts once', async t => {
  const { tap, last, seen } = setup(t)
  assert.equal(last().buttons[0].action, 'start')
  assert.deepEqual(tap('start'), [])
  assert.equal(seen.opens, 1)
  assert.equal(last().buttons[0].action.id, 'finish')
  assert.match(last().line, /录音中/)
  assert.doesNotMatch(JSON.stringify(seen.changes), /F8|倒计时|秒|[0-9]+:|确认/)
  assert.equal(seen.posts, 0)
  const done = tap('finish')
  assert.equal(seen.closes, 1)
  assert.equal(done.pending.timeoutMs, 60000)
  assert.deepEqual(await done.result(new AbortController().signal), [{ type: 'insert', text: '你好，DSH Go。' }])
  assert.equal(seen.posts, 1)
  assert.doesNotMatch(JSON.stringify(seen.changes), /你好|demo/)
  assert.equal(last().buttons[0].action, 'start')
})

test('the capsule toggles the same take and a 65-second WAV stays intact', async t => {
  const data = Buffer.alloc(44 + 65 * 32000)
  wave().copy(data)
  data.writeUInt32LE(data.length - 8, 4)
  data.writeUInt32LE(data.length - 44, 40)
  const { toggle, seen } = setup(t, {
    device: { finish: () => data },
    transcribe: async audio => {
      assert.equal(audio.length, 44 + 65 * 32000)
      return { text: 'done' }
    },
  })
  assert.deepEqual(toggle(), [])
  assert.equal(seen.closes, 0)
  const reply = toggle()
  assert.equal(seen.closes, 1)
  assert.deepEqual(await reply.result(new AbortController().signal), [{ type: 'insert', text: 'done' }])
  assert.ok(data.every(byte => !byte))
})

test('cross-session, stale and non-local controls never end a take or obtain text', t => {
  const first = new AbortController()
  let current = first
  const { action, tap, last, seen, toggle } = setup(t, { owner: () => current })
  tap('start')
  const stale = last().buttons
  tap('cancel')
  tap('start')
  for (const other of [{ ...scope, sessionId: 'other' }, { ...scope, backend: 'codex' }]) {
    let data
    action.dock.data(other, d => { data = d }, event)()
    assert.equal(data.buttons[0].action, 'start')
    assert.deepEqual(tap('cancel', other), [])
    assert.deepEqual(tap('finish', other), [])
  }
  assert.deepEqual(tap('finish', scope, stale), [])
  current = new AbortController()
  assert.equal(tap('finish').type, 'toast')
  current = undefined
  assert.equal(toggle().type, 'toast')
  assert.equal(seen.closes, 1)
  assert.equal(seen.posts, 0)
  first.abort()
  assert.equal(seen.closes, 2)
  assert.equal(toggle().type, 'toast')
  assert.equal(seen.opens, 2)
})

test('disconnect, explicit cancel and unload close the mic without uploading', t => {
  for (const way of ['disconnect', 'cancel', 'unload']) {
    const { tap, action, seen, client } = setup(t)
    tap('start')
    if (way === 'disconnect') client.abort()
    else if (way === 'cancel') tap('cancel')
    else action.dispose()
    assert.equal(seen.closes, 1)
    assert.equal(seen.posts, 0)
  }
})

test('loss of foreground stops capture and does not send a clip', async t => {
  const { toggle, seen, last } = setup(t, { device: {
    poll() { throw Object.assign(new Error('secret'), { code: 'focus' }) },
  } })
  toggle()
  await delay(70)
  assert.equal(seen.closes, 1)
  assert.equal(seen.posts, 0)
  assert.match(last().line, /前台/)
  assert.equal(last().buttons[0].action, 'start')
})

test('at the memory ceiling, stop capture but wait for Stop before upload', async t => {
  const { tap, seen, last } = setup(t, { device: { poll: () => ({ phase: 'full' }) } })
  tap('start')
  await delay(70)
  assert.equal(seen.closes, 1)
  assert.equal(seen.posts, 0)
  assert.match(last().line, /已满/)
  await tap('finish').result(new AbortController().signal)
  assert.equal(seen.posts, 1)
})

test('cancellation during transcription aborts ASR and ignores a late response', async t => {
  let signal
  const { tap } = setup(t, {
    transcribe: async (_audio, _config, abort) => {
      signal = abort
      await new Promise(resolve => abort.addEventListener('abort', resolve, { once: true }))
      return { text: 'late' }
    },
  })
  tap('start')
  const done = tap('finish').result(new AbortController().signal)
  tap('cancel')
  assert.ok(signal.aborted)
  assert.deepEqual(await done, [])
})

test('Host exit closes an active recorder synchronously and exactly once', () => {
  const code = [
    "import { capture } from './src/recorder.js'",
    "import { writeSync } from 'node:fs'",
    "const device = { poll: () => ({}), cancel: () => writeSync(1, 'closed') }",
    "capture(() => device, new AbortController().signal, () => process.exit(0), () => process.exit(1))",
  ].join('\n')
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', code],
    { encoding: 'utf8', timeout: 5000, windowsHide: true })
  assert.equal(child.status, 0)
  assert.equal(child.stdout, 'closed')
})

test('bad configuration, device and ASR failures expose no private detail', async t => {
  const fail = () => { throw new Error('private-value') }
  for (const name of ['configure', 'open', 'transcribe']) {
    const { toggle, seen } = setup(t, { [name]: fail })
    const start = toggle()
    const result = name === 'transcribe' ? await toggle().result(new AbortController().signal) : start
    assert.equal(result.type, 'toast')
    assert.doesNotMatch(result.text, /private-value/)
    if (name === 'configure') assert.equal(seen.opens, 0)
  }
  assert.throws(() => validateRecording(Buffer.alloc(50)), { code: 'recorder' })
})

test('slow recognition outlives the bridge wait and stays in the same chat', async t => {
  const done = Promise.withResolvers()
  const { tap, last } = setup(t, { handoffMs: 2, transcribe: () => done.promise })
  tap('start')
  assert.deepEqual(await tap('finish').result(new AbortController().signal), [])
  done.resolve({ text: 'private' })
  await delay(0)
  assert.doesNotMatch(JSON.stringify(last()), /private/)
  assert.deepEqual(tap('insert', { ...scope, sessionId: 'other' }), [])
  assert.deepEqual(tap('insert'), [{ type: 'insert', text: 'private' }])
  assert.equal(last().buttons[0].action, 'start')
})

test('long transcripts are inserted in ordered batches without cutting Unicode', async t => {
  const text = '说话😀 hello '.repeat(1000)
  const { toggle, tap, last } = setup(t, { transcribe: async () => ({ text }) })
  toggle()
  const first = await toggle().result(new AbortController().signal)
  assert.equal(first.length, 4)
  const batch = [...first, ...tap('insert')]
  assert.ok(batch.every(e => e.type === 'insert' && Array.from(e.text).length <= 2000))
  assert.equal(batch.map(e => e.text).join(''), text)
  assert.equal(last().buttons[0].action, 'start')
})

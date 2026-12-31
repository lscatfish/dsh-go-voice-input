import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { apply } from 'dsh-go-voice-input'
import { createDictation } from '../src/dictation.js'
import { validateRecording } from '../src/recorder.js'
import { wave } from './wave.js'

const scope = { sessionId: 'demo', backend: 'dsh' }
const event = { locale: 'zh-CN' }
const recording = { phase: 'recording', ms: 2300, peak: 17000 }
const finished = { phase: 'finish', ms: 40000, peak: 0 }

function setup(t, options = {}) {
  const seen = { opens: 0, closes: 0, posts: 0, changes: [] }
  const device = {
    poll: () => recording,
    finish: wave,
    cancel: () => { seen.closes++ },
    ...options.device,
  }
  const action = createDictation({
    configure: () => ({ model: 'demo' }),
    open() { seen.opens++; return device },
    transcribe: async () => { seen.posts++; return { text: '你好，DSH Go。' } },
    ...options,
  })
  const unsubscribe = action.dock.data(scope, d => seen.changes.push(d), event)
  t.after(() => { unsubscribe(); action.dispose() })
  const last = () => seen.changes.at(-1)
  const tap = (id, target = scope, controls = last().buttons) => {
    const button = controls.find(b => b.action?.id === id)
    assert.ok(button, 'Button missing: ' + id)
    return action.dock.actions[id](target, { ...event, action: id, value: button.action.args })
  }
  const run = (signal = new AbortController().signal) => action.dock.actions.start(scope, event).result(signal)
  return { seen, device, action, run, tap, last }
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

test('only the initiating pending action can insert text, the dock gets only controls and levels', async t => {
  const { action, tap, last, seen } = setup(t)
  const request = action.invoke(scope, event)
  assert.equal(request.pending.timeoutMs, 60000)
  assert.equal(seen.opens, 0)
  const done = request.result(new AbortController().signal)
  assert.equal(action.invoke(scope, event).type, 'toast')
  assert.match(last().line, /00:02/)
  assert.equal(last().buttons.length, 2)
  assert.deepEqual(tap('finish'), [])
  assert.deepEqual(await done, { type: 'insert', text: '你好，DSH Go。' })
  assert.doesNotMatch(JSON.stringify(seen.changes), /你好|demo/)
  assert.equal(seen.closes, 1)
  assert.equal(seen.posts, 1)
  assert.equal(last().buttons[0].action, 'start')
})

test('the confirmation phase offers cancel only and never submits an unapproved clip', async t => {
  const { run, last, tap, seen } = setup(t, { device: { poll: () => ({ phase: 'armed', ms: 10000 }) } })
  const done = run()
  assert.match(last().line, /F8/)
  assert.deepEqual(last().buttons.map(b => b.action.id), ['cancel'])
  tap('cancel')
  assert.deepEqual(await done, [])
  assert.equal(seen.posts, 0)
  assert.equal(seen.closes, 1)
})

test('stale buttons, other sessions and other backends cannot finish or cancel a take', async t => {
  const { run, tap, last, action, seen } = setup(t)
  const first = run()
  const stale = last().buttons
  tap('cancel')
  await first
  const next = run()
  for (const other of [{ ...scope, sessionId: 'other' }, { ...scope, backend: 'codex' }]) {
    let state
    action.dock.data(other, d => { state = d }, event)()
    assert.equal(state.buttons[0].action, 'start')
    tap('cancel', other)
    tap('finish', other)
  }
  tap('cancel', scope, stale)
  tap('finish', scope, stale)
  assert.equal(seen.closes, 1)
  tap('finish')
  assert.equal((await next).type, 'insert')
  assert.equal(seen.posts, 1)
})

test('disconnect, explicit cancel or unloading releases the device without uploading', async t => {
  for (const way of ['disconnect', 'cancel', 'unload']) {
    const { run, tap, action, seen } = setup(t)
    const caller = new AbortController()
    const done = run(caller.signal)
    if (way === 'disconnect') caller.abort()
    else if (way === 'cancel') tap('cancel')
    else action.dispose()
    assert.equal(seen.closes, 1)
    assert.deepEqual(await done, [])
    assert.equal(seen.posts, 0)
  }
})

test('cancel during transcription aborts the network request and ignores a late response', async t => {
  let signal, ready
  const posted = new Promise(resolve => { ready = resolve })
  const { run, tap, last } = setup(t, {
    device: { poll: () => finished },
    transcribe: async (_audio, _config, abort) => {
      signal = abort
      ready()
      await new Promise(resolve => abort.addEventListener('abort', resolve, { once: true }))
      return { text: 'late' }
    },
  })
  const done = run()
  await posted
  assert.match(last().line, /转写/)
  tap('cancel')
  assert.ok(signal.aborted)
  assert.deepEqual(await done, [])
})

test('explicit Host exit closes an active recorder synchronously and exactly once', () => {
  const code = [
    "import { readClip } from './src/recorder.js'",
    "import { writeSync } from 'node:fs'",
    "const device = { poll: () => ({phase:'recording'}), cancel: () => writeSync(1, 'closed') }",
    "readClip(() => device, {}, new AbortController().signal, () => process.exit(0))",
  ].join('\n')
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', code],
    { encoding: 'utf8', timeout: 5000, windowsHide: true })
  assert.equal(child.status, 0)
  assert.equal(child.stdout, 'closed')
})

test('a second F8 or the time limit finishes the same take, never sending a message', async t => {
  let calls = 0
  const { run, seen } = setup(t, { device: { poll: () => ++calls === 1 ? recording : finished } })
  assert.deepEqual(await run(), { type: 'insert', text: '你好，DSH Go。' })
  assert.equal(seen.posts, 1)
  assert.equal(seen.closes, 1)
})

test('loss of focus, missing confirmation and malformed WAV fail closed', async t => {
  for (const code of ['focus', 'approval', 'recorder']) {
    const { run, seen } = setup(t, { device: {
      poll() {
        if (code === 'recorder') return finished
        throw Object.assign(new Error('private-value'), { code })
      },
      finish: () => Buffer.alloc(20),
    } })
    const result = await run()
    assert.equal(result.type, 'toast')
    assert.doesNotMatch(result.text, /private-value/)
    assert.equal(seen.posts, 0)
    assert.equal(seen.closes, 1)
  }
  assert.throws(() => validateRecording(Buffer.alloc(44 + 41 * 32000)), { code: 'recorder' })
})

test('configuration, device and ASR errors disclose no private detail', async t => {
  const fail = () => { throw new Error('private-value') }
  for (const name of ['configure', 'open', 'transcribe']) {
    const { action, seen } = setup(t, { [name]: fail, device: { poll: () => finished } })
    const start = action.invoke(scope, event)
    const result = start.pending ? await start.result(new AbortController().signal) : start
    assert.equal(result.type, 'toast')
    assert.doesNotMatch(result.text, /private-value/)
    if (name === 'configure') assert.equal(seen.opens, 0)
  }
})

test('empty and oversized transcripts are never inserted or truncated', async t => {
  for (const [text, type] of [['  ', 'toast'], ['a'.repeat(2001), 'toast'], ['a'.repeat(2000), 'insert']]) {
    const { run } = setup(t, { device: { poll: () => finished }, transcribe: async () => ({ text }) })
    assert.equal((await run()).type, type)
  }
})

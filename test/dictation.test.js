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
  const seen = { opens: 0, closes: 0, posts: 0 }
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
  t.after(() => action.dispose())
  const toggle = (target = scope) => action.invoke(target, event)
  return { seen, device, action, client, toggle }
}

test('one capsule without a dock, no chat permissions or recording on load', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)))
  assert.equal(pkg.dshGo.wants, undefined)
  assert.deepEqual(Object.keys(pkg.dshGo.contributes), ['composer.strip', 'composer.actions'])
  const items = pkg.dshGo.contributes['composer.actions']
  assert.equal(items.length, 1)
  const [item] = items
  assert.deepEqual(item.backends, ['*'])
  assert.equal(item.icon, 'mic')
  let teardown, start, subscribe
  apply({
    inject(names, bind) {
      assert.deepEqual(names, ['dshGo'])
      bind({
        on() {},
        effect(fn) { teardown = fn() },
        dshGo: {
          on(id, fn) { assert.equal(id, item.id); start = fn },
          strip(id, fn) {
            assert.equal(id, pkg.dshGo.contributes['composer.strip'][0].id)
            subscribe = fn
          },
          dock() { assert.fail('duplicate dock') },
        },
      })
    },
  })
  const frames = []
  const unsubscribe = subscribe(scope, frame => frames.push(frame))
  assert.deepEqual(frames, [{ text: '' }])
  unsubscribe()
  teardown()
  assert.deepEqual(start(scope, event), [])
})

test('one tap immediately records, the same button stops and inserts once', async t => {
  const { toggle, seen, action } = setup(t)
  const frames = []
  t.after(action.subscribe(scope, frame => frames.push(frame), event))
  assert.deepEqual(toggle(), [])
  assert.equal(frames.at(-1).text, '录音中 00:00  ▁ ▁ ▁ ▁ ▁ ▁ ▁')
  assert.equal(seen.opens, 1)
  assert.equal(seen.posts, 0)
  const done = toggle()
  assert.equal(seen.closes, 1)
  assert.match(frames.at(-1).text, /正在转写/)
  assert.equal(done.pending.timeoutMs, 60000)
  assert.deepEqual(await done.result(new AbortController().signal), [{ type: 'insert', text: '你好，DSH Go。' }])
  assert.equal(seen.posts, 1)
  assert.deepEqual(frames.at(-1), { text: '' })
})

test('live meter shows peaks and elapsed time only in the recording chat', async t => {
  let peak = 30000
  const { toggle, action, client } = setup(t, { device: { poll: () => ({ peak }) } })
  const frames = [], other = []
  t.after(action.subscribe(scope, frame => frames.push(frame.text), event))
  t.after(action.subscribe({ ...scope, sessionId: 'other' }, frame => other.push(frame.text), event))
  toggle()
  await delay(350)
  assert.match(frames.at(-1), /█$/)
  peak = 0
  await delay(850)
  assert.match(frames.at(-1), /^录音中 00:0[1-9]  .*▁$/)
  assert.ok(frames.every(line => line.length <= 24))
  assert.deepEqual(other, [''])
  client.abort()
  assert.equal(frames.at(-1), '')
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

test('cross-session and non-local controls never end a take or obtain text', t => {
  const first = new AbortController()
  let current = first
  const { seen, toggle } = setup(t, { owner: () => current })
  toggle()
  for (const other of [{ ...scope, sessionId: 'other' }, { ...scope, backend: 'codex' }]) {
    assert.equal(toggle(other).type, 'toast')
    assert.equal(seen.closes, 0)
  }
  current = new AbortController()
  assert.equal(toggle().type, 'toast')
  current = undefined
  assert.equal(toggle().type, 'toast')
  assert.equal(seen.closes, 0)
  assert.equal(seen.posts, 0)
  first.abort()
  assert.equal(seen.closes, 1)
  assert.equal(toggle().type, 'toast')
  assert.equal(seen.opens, 1)
})

test('disconnect and unload close the mic without uploading', t => {
  for (const way of ['disconnect', 'unload']) {
    const { toggle, action, seen, client } = setup(t)
    toggle()
    if (way === 'disconnect') client.abort()
    else action.dispose()
    assert.equal(seen.closes, 1)
    assert.equal(seen.posts, 0)
  }
})

test('loss of foreground stops capture and does not send a clip', async t => {
  const { toggle, seen } = setup(t, { device: {
    poll() { throw Object.assign(new Error('secret'), { code: 'focus' }) },
  } })
  toggle()
  await delay(70)
  assert.equal(seen.closes, 1)
  assert.equal(seen.posts, 0)
  assert.match(toggle().text, /前台/)
})

test('at the memory ceiling, stop capture but wait for Stop before upload', async t => {
  const { toggle, seen } = setup(t, { device: { poll: () => ({ phase: 'full' }) } })
  toggle()
  await delay(70)
  assert.equal(seen.closes, 1)
  assert.equal(seen.posts, 0)
  await toggle().result(new AbortController().signal)
  assert.equal(seen.posts, 1)
})

test('cancellation during transcription aborts ASR and ignores a late response', async t => {
  let signal
  const { toggle } = setup(t, {
    transcribe: async (_audio, _config, abort) => {
      signal = abort
      await new Promise(resolve => abort.addEventListener('abort', resolve, { once: true }))
      return { text: 'late' }
    },
  })
  toggle()
  const caller = new AbortController()
  const done = toggle().result(caller.signal)
  caller.abort()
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
  const { toggle } = setup(t, { handoffMs: 2, transcribe: () => done.promise })
  toggle()
  assert.match((await toggle().result(new AbortController().signal)).text, /稍后/)
  done.resolve({ text: 'private' })
  await delay(0)
  assert.equal(toggle({ ...scope, sessionId: 'other' }).type, 'toast')
  assert.deepEqual(toggle(), [{ type: 'insert', text: 'private' }])
})

test('long transcripts are inserted in ordered batches without cutting Unicode', async t => {
  const text = '说话😀 hello '.repeat(1000)
  const { toggle, tap, last } = setup(t, { transcribe: async () => ({ text }) })
  toggle()
  const first = await toggle().result(new AbortController().signal)
  assert.equal(first.length, 4)
  assert.equal(first.at(-1).type, "toast")
  const batch = [...first.slice(0, -1), ...toggle()]
  assert.ok(batch.every(e => e.type === 'insert' && Array.from(e.text).length <= 2000))
  assert.equal(batch.map(e => e.text).join(''), text)
})

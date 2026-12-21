const test = require('node:test')
const assert = require('node:assert/strict')
const { createPluginHost } = require('../ui/lib/plugin-host.mjs')

test('only changed plugins restart and cleanups run in reverse order once', async () => {
  const host = createPluginHost()
  const events = []
  const plugin = (id, version) => ({
    id, version,
    activate(ctx) {
      events.push('start ' + id)
      ctx.onDispose(() => events.push('end ' + id))
      return () => events.push('stop ' + id)
    },
  })
  await host.reconcile([plugin('a', 1), plugin('b', 1)])
  await host.reconcile([plugin('a', 2), plugin('b', 1)])
  await host.dispose()
  await host.dispose()
  assert.deepEqual(events, ['start a', 'start b', 'stop a', 'end a', 'start a',
    'stop a', 'end a', 'stop b', 'end b'])
})

test('activation failure rolls back, isolates cleanup errors and allows retry', async t => {
  t.mock.method(console, 'warn', () => {})
  const host = createPluginHost()
  const events = []
  const broken = { id: 'a', activate(ctx) {
    ctx.onDispose(() => events.push('rollback'))
    ctx.onDispose(() => { throw Error('cleanup') })
    throw Error('activation')
  } }
  const other = { id: 'b', activate() { events.push('other') } }
  await host.reconcile([broken, other])
  await host.reconcile([{ id: 'a', activate() { events.push('retry') } }, other])
  assert.deepEqual(events, ['rollback', 'other', 'retry'])
  assert.equal(console.warn.mock.callCount(), 2)
})

test('a disable waits for in-flight activation and async disposal', async () => {
  const host = createPluginHost()
  const events = []
  const pending = Promise.withResolvers()
  const start = host.reconcile([{ id: 'slow', async activate() {
    await pending.promise
    events.push('ready')
    return async () => { await Promise.resolve(); events.push('stopped') }
  } }])
  const stop = host.dispose()
  pending.resolve()
  await Promise.all([start, stop])
  assert.deepEqual(events, ['ready', 'stopped'])
})

test('reactive services follow providers, including replacement and removal', async () => {
  const host = createPluginHost()
  const events = []
  const provider = version => ({
    id: 'source', version,
    activate(ctx) {
      ctx.provide({ version })
      return () => events.push('stop source')
    },
  })
  const middle = { id: 'middle', requires: ['source'], activate(ctx) {
    ctx.provide(ctx.services.source.version)
    return () => events.push('stop middle')
  } }
  const consumer = { id: 'consumer', requires: ['middle'], activate(ctx) {
    events.push(ctx.services.middle)
    return () => events.push('stop consumer')
  } }
  const consumers = [consumer, middle]
  const waiting = await host.reconcile(consumers)
  assert.match(waiting.get('middle'), /source/)
  await host.reconcile([...consumers, provider(1)])
  await host.reconcile([...consumers, provider(2)])
  await host.reconcile(consumers)
  await host.reconcile([...consumers, provider(3)])
  assert.deepEqual(events, [1, 'stop consumer', 'stop middle', 'stop source',
    2, 'stop consumer', 'stop middle', 'stop source', 3])
})

test('cycles block their consumers and recover without restarting unrelated plugins', async () => {
  const host = createPluginHost()
  const calls = []
  const plugin = (id, ...requires) => ({ id, requires, activate() { calls.push(id) } })
  const cycle = [plugin('a', 'b'), plugin('b', 'a'), plugin('blocked', 'b'), plugin('other')]
  const errors = await host.reconcile(cycle)
  assert.match(errors.get('a'), /Circular/)
  assert.match(errors.get('b'), /Circular/)
  assert.match(errors.get('blocked'), /Waiting/)
  assert.deepEqual(calls, ['other'])
  cycle[1] = plugin('b')
  assert.equal((await host.reconcile(cycle)).size, 0)
  assert.deepEqual(calls, ['other', 'b', 'a', 'blocked'])
})

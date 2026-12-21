const test = require('node:test')
const assert = require('node:assert/strict')
const { createCatalog } = require('../plugins/catalog')

function fixture() {
  const files = new Map([
    ['plugins/example/plugin.yml', 'name: Example\nrequires: [notes]\nenabled: true'],
    ['plugins/example/index.js', 'throw Error("must not run at discovery")'],
    ['plugins/broken/plugin.yml', 'name: Broken\nrequires: wrong'],
  ])
  const catalog = createCatalog({
    list: () => ['example', 'broken', 'no-manifest'].map(name => ({ name, isDirectory: true })),
    exists: name => files.has(name),
    read: name => files.get(name),
    write: (name, value) => files.set(name, value),
    resolve: name => '/tmp/Plugin Folder/' + name,
  })
  return { catalog, files }
}

test('metadata discovery is opt-in and invalid manifests are isolated', () => {
  const { catalog } = fixture()
  const [broken, example] = catalog.discover()
  assert.match(broken.error, /requires/)
  assert.equal(example.enabled, false)
  assert.equal(example.entry, undefined)
  assert.deepEqual(example.requires, ['notes'])
  assert.throws(() => catalog.update('../test', { enabled: true }), /Invalid/)
})

test('entry version changes with code and settings persist across toggles', () => {
  const { catalog, files } = fixture()
  catalog.update('example', { enabled: true })
  const old = catalog.discover()[1].entry
  assert.match(old, /Plugin%20Folder/)
  catalog.update('example', { key: 'flag', value: false })
  catalog.update('example', { enabled: false })
  catalog.update('example', { enabled: true })
  assert.equal(catalog.discover()[1].entry, old)
  files.set('plugins/example/index.js', 'export default {}')
  const updated = catalog.discover()[1]
  assert.notEqual(old, updated.entry)
  assert.deepEqual(updated.preferences, { flag: false })
})

test('built-in plugins start enabled and cannot be shadowed by local folders', () => {
  const files = new Map([['plugins/address-bar/plugin.yml', 'name: Local']])
  const entry = './plugins/address-bar/index.js'
  const catalog = createCatalog({
    builtins: [{ id: 'address-bar', name: 'Address bar', entry }],
    list: () => [{ name: 'address-bar', isDirectory: true }],
    exists: name => files.has(name),
    read: name => files.get(name),
    write: (name, value) => files.set(name, value),
  })
  assert.equal(catalog.discover().length, 1)
  assert.equal(catalog.discover()[0].enabled, true)
  assert.equal(catalog.discover()[0].entry, entry)
  catalog.update('address-bar', { enabled: false })
  assert.equal(catalog.discover()[0].enabled, false)
})

const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const vm = require('node:vm')
const fs = require('node:fs')
const path = require('node:path')
const yaml = require('js-yaml')
const { createSiteRules } = require('../plugins/site-rules')

function page(url, rules, readFile) {
  const contents = new EventEmitter()
  const styles = new Map()
  const redirects = []
  const window = new EventTarget()
  window.navigation = new EventTarget()
  const document = new EventTarget()
  const location = new URL(url)
  location.replace = to => redirects.push(to)
  const world = vm.createContext({ window, location, document })
  contents.mainFrame = { executeJavaScript: async source => vm.runInContext(source, world) }
  contents.getURL = () => location.href
  contents.isDestroyed = () => false
  contents.insertCSS = async css => {
    const key = Symbol()
    styles.set(key, css)
    return key
  }
  contents.removeInsertedCSS = async key => assert.equal(styles.delete(key), true)
  const { refresh } = createSiteRules(contents, () => ({ rules }), readFile)
  contents.emit('did-finish-load')
  return { refresh, window, document, contents, location, styles, redirects }
}

test('site rules follow SPA URLs, hot reload and remove owned effects', async () => {
  const rule = { name: 'test', matches: ['https://example.org/posts/*'], enabled: true, css: ['style'], js: ['script'] }
  const files = { style: 'body {}', script: `
    ctx.effect(() => {
      window.live = true
      return () => { window.live = false }
    })
    ctx.on(document, 'ping', () => window.count++)
  ` }
  const p = page('https://example.org/posts/1', [rule], name => files[name])
  p.window.count = 0
  const ping = () => p.document.dispatchEvent(new Event('ping'))
  await p.refresh()
  const [key] = p.styles.keys()
  await p.refresh()
  assert.equal(p.styles.size, 1)
  assert.ok(p.styles.has(key))
  ping()
  assert.equal(p.window.count, 1)
  files.style = 'body { color: red }'
  await p.refresh()
  assert.deepEqual([...p.styles.values()], [files.style])
  ping()
  assert.equal(p.window.count, 2)
  p.location.pathname = '/other'
  p.contents.emit('did-navigate-in-page', {}, p.location.href, true)
  await new Promise(setImmediate)
  ping()
  assert.equal(p.window.count, 2)
  assert.equal(p.window.live, false)
  assert.equal(p.styles.size, 0)
})

test('all shipped rules can be toggled on the current document', async () => {
  const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8')
  const { rules } = yaml.load(read('sites/sites.yaml'))
  for (const [name, url, target, event, destination] of [
    ['YouTube', 'https://www.youtube.com/watch?v=1', 'document', 'yt-navigate-finish', '/feed/subscriptions'],
    ['Instagram', 'https://www.instagram.com/profile/', 'navigation', 'currententrychange', '/?variant=following'],
    ['Twitter', 'https://x.com/home'],
  ]) {
    const rule = rules.find(r => r.name === name)
    const p = page(url, rules, read)
    await p.refresh()
    assert.equal(p.styles.size, 1)
    const fire = () => {
      if (target) (p[target] || p.window[target]).dispatchEvent(new Event(event))
    }
    p.location.pathname = '/'
    fire()
    rule.enabled = false
    await p.refresh()
    fire()
    assert.equal(p.styles.size, 0)
    assert.deepEqual(p.redirects, destination ? [destination] : [])
    rule.enabled = true
    await p.refresh()
    assert.equal(p.styles.size, 1)
    p.window.dispatchEvent(new Event('pagehide'))
    fire()
    assert.deepEqual(p.redirects, destination ? [destination, destination] : [])
  }
})

test('a bad rule cannot leak its CSS or listeners or prevent a sibling from loading', async t => {
  t.mock.method(console, 'warn', () => {})
  const common = { enabled: true, matches: ['*'] }
  const rules = [
    { ...common, name: 'malformed', css: 'bad' },
    { ...common, name: 'broken', css: ['bad'], js: ['throw'] },
    { ...common, name: 'working', css: ['good'] },
  ]
  const p = page('https://example.org/', rules, name => name === 'throw'
    ? "ctx.on(document, 'ping', () => window.leaked = true); throw Error('failed')"
    : name)
  await p.refresh()
  p.document.dispatchEvent(new Event('ping'))
  assert.equal(p.window.leaked, undefined)
  assert.deepEqual([...p.styles.values()], ['good'])
  rules.length = 0
  await p.refresh()
  assert.equal(p.styles.size, 0)
})

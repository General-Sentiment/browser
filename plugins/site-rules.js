const { randomUUID } = require('node:crypto')
const { createPluginHost, createScope } = require('../ui/lib/plugin-host.mjs')

// Serialized into the page's main world. No IPC, filesystem or Node handles.
function runSiteScript(key, url, createScope, activate) {
  if (location.href !== url) return false
  const { ctx, dispose } = createScope()
  Object.defineProperty(window, key, { value: dispose, configurable: true })
  ctx.onDispose(() => { delete window[key] })
  ctx.on(window, 'pagehide', dispose)
  try {
    const cleanup = activate(ctx)
    if (typeof cleanup === 'function') ctx.onDispose(cleanup)
    return true
  } catch (error) {
    dispose()
    throw error
  }
}

function urlMatchesPattern(url, pattern) {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
  return new RegExp('^' + escaped + '$').test(url)
}

function createSiteRules(contents, loadConfig, readFile) {
  let host

  function refresh() {
    if (!host || contents.isDestroyed()) return
    const current = host
    const url = contents.getURL()
    const frame = contents.mainFrame
    const valid = () => current === host && !contents.isDestroyed() && contents.getURL() === url
    const plugins = []
    const rules = loadConfig()?.rules
    if (!Array.isArray(rules)) return
    for (const rule of rules) {
      if (!rule?.enabled || !Array.isArray(rule.matches)) continue
      if (!rule.matches.some(pattern => typeof pattern === 'string' && urlMatchesPattern(url, pattern))) continue
      const id = rule.id || rule.name
      if (!id || ![rule.css, rule.js].every(files => files == null ||
        (Array.isArray(files) && files.every(file => typeof file === 'string')))) {
        console.warn('Invalid site rule', id)
        continue
      }
      const css = (rule.css || []).map(readFile)
      const scripts = (rule.js || []).map(readFile)
      plugins.push({
        id,
        version: JSON.stringify([css, scripts]),
        async activate(ctx) {
          for (const source of css) {
            if (!valid() || source == null) throw new Error('Stale or missing stylesheet')
            const key = await contents.insertCSS(source)
            ctx.onDispose(() => {
              if (current === host) return contents.removeInsertedCSS(key)
            })
          }
          for (const source of scripts) {
            if (!valid() || source == null) throw new Error('Stale or missing script')
            const key = '__generalBrowser_' + randomUUID()
            const code = `(${runSiteScript})(${JSON.stringify(key)}, ${JSON.stringify(url)}, ${createScope}, function(ctx) {
              ${source}
            })`
            if (!await frame.executeJavaScript(code)) throw new Error('Document changed')
            ctx.onDispose(() => {
              if (current === host) return frame.executeJavaScript('window[' + JSON.stringify(key) + ']?.()')
            })
          }
        },
      })
    }
    return current.reconcile(plugins)
  }

  function reset() {
    const previous = host
    host = null
    // Chromium drops the old document's CSS. Its pagehide handler owns JS cleanup.
    previous?.dispose()
  }
  contents.on('did-navigate', reset)
  contents.on('did-finish-load', () => {
    host ||= createPluginHost()
    refresh()
  })
  contents.on('did-navigate-in-page', (_event, _url, main) => {
    if (main) refresh()
  })
  contents.once('destroyed', reset)
  return { refresh }
}

module.exports = { createSiteRules }

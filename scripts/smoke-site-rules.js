// Isolated Electron smoke test. No browser profile or external sites required.
const { app, BrowserWindow, protocol } = require('electron')
const assert = require('node:assert/strict')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { createSiteRules } = require('../plugins/site-rules')

const profile = mkdtempSync(join(tmpdir(), 'browser-rules-'))
app.setPath('userData', profile)
app.once('quit', () => rmSync(profile, { recursive: true, force: true }))

app.whenReady().then(async () => {
  protocol.handle('https', () => new Response('<body>Test</body>', {
    headers: { 'Content-Type': 'text/html' },
  }))
  const win = new BrowserWindow({ show: false })
  const wc = win.webContents
  const rule = { name: 'Example', enabled: true, matches: ['https://example.test/feed*'], css: ['style'], js: ['script'] }
  const files = {
    style: 'body { --test: enabled }',
    script: `
      window.starts = (window.starts || 0) + 1
      ctx.on(document, 'ping', () => window.hits = (window.hits || 0) + 1)
      ctx.onDispose(() => window.stops = (window.stops || 0) + 1)
    `,
  }
  const { refresh } = createSiteRules(wc, () => ({ rules: [rule] }), name => files[name])
  const check = async (css, starts, stops, hits) => {
    const result = await wc.executeJavaScript(`
      document.dispatchEvent(new Event('ping'))
      ;[getComputedStyle(document.body).getPropertyValue('--test'), window.starts, window.stops || 0, window.hits]
    `)
    assert.deepEqual(result, [css, starts, stops, hits])
  }
  await wc.loadURL('https://example.test/feed')
  await refresh()
  await check('enabled', 1, 0, 1)
  rule.enabled = false
  await refresh()
  await check('', 1, 1, 1)
  rule.enabled = true
  await refresh()
  await check('enabled', 2, 1, 2)
  files.style = 'body { --test: changed }'
  await refresh()
  await check('changed', 3, 2, 3)
  await wc.executeJavaScript("history.pushState({}, '', '/other')")
  await refresh()
  await check('', 3, 3, 3)
  await wc.executeJavaScript("history.replaceState({}, '', '/feed')")
  await refresh()
  await check('changed', 4, 3, 4)
  await wc.loadURL('https://example.test/feed')
  await refresh()
  await check('changed', 1, 0, 1)
  win.destroy()
  console.log('Electron site lifecycle passed')
}).catch(error => {
  console.error(error)
  app.exit(1)
}).then(() => app.quit())

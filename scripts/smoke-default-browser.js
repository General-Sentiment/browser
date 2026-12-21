// Simulate a packaged launch without changing the OS default or opening System Settings.
const { app, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'browser-default-'))
app.setPath('home', profile)
app.setPath('userData', profile)
assert.equal(app.getPath('home'), profile)
const requests = []
const defaults = new Set()
app.isDefaultProtocolClient = scheme => defaults.has(scheme)
app.setAsDefaultProtocolClient = scheme => { requests.push(scheme); return true }
Object.defineProperty(app, 'isPackaged', { value: true })
require('electron-updater').autoUpdater.checkForUpdates = async () => null
require('../main')

app.whenReady().then(async () => {
  const overlay = BrowserWindow.getAllWindows()[0].contentView.children.at(-1).webContents
  overlay.setBackgroundThrottling(false)
  const js = code => overlay.executeJavaScript(code)
  async function until(expression) {
    for (let i = 0; i < 100; i++) {
      if (await js(expression)) return
      await wait(50)
    }
    throw Error('Timed out waiting for ' + expression)
  }
  await until("!!document.querySelector('.settings-gear')")
  assert.deepEqual(requests, [])
  await js("document.querySelector('.settings-gear').click()")
  const button = "[...document.querySelectorAll('button')].find(b => b.textContent === 'Set as default')"
  await until('!!' + button)
  assert.deepEqual(requests, [])
  await js(button + '.click()')
  await js('window.browser.isDefaultBrowser()')
  assert.deepEqual(requests.sort(), ['http', 'https'])
  defaults.add('http')
  defaults.add('https')
  await js("window.dispatchEvent(new Event('focus'))")
  await until("!!document.querySelector('.settings-view') && !(" + button + ")")
  assert.equal(requests.length, 2)
  console.log('No requests on launch or opening Settings. Only the button requested web links.')
}).catch(error => {
  console.error(error)
  app.exit(1)
}).then(() => app.quit())

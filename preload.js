const { contextBridge, ipcRenderer } = require('electron')

// Two CRUD namespaces, same surface, different scope:
//   data.*  scoped to ~/.general-browser/  (relative paths only)
//   fs.*    unscoped                       (absolute paths or ~/...)
// Use to persist feature state without reaching for localStorage or a
// separate DB. Page webviews have no preload, so no access.

// Preload runs sandboxed, so npm modules (e.g. js-yaml) can't be required
// here. Anything that needs parsing goes through IPC into the main process.

function makeApi(prefix) {
  const defaultList = prefix === 'data' ? '' : '~'
  return {
    read:       (name)       => ipcRenderer.invoke(`${prefix}-read`, name),
    write:      (name, text) => ipcRenderer.invoke(`${prefix}-write`, name, text),

    readBytes:  (name)        => ipcRenderer.invoke(`${prefix}-read-bytes`, name),
    writeBytes: (name, bytes) => ipcRenderer.invoke(`${prefix}-write-bytes`, name, bytes),

    readJSON: async (name) => {
      const r = await ipcRenderer.invoke(`${prefix}-read`, name)
      if (!r.ok) return r
      try { return { ok: true, data: JSON.parse(r.data) } }
      catch (err) { return { ok: false, error: err.message } }
    },
    writeJSON: (name, obj) => ipcRenderer.invoke(`${prefix}-write`, name, JSON.stringify(obj, null, 2)),

    readBlob: async (name, type) => {
      const r = await ipcRenderer.invoke(`${prefix}-read-bytes`, name)
      if (!r.ok) return r
      return { ok: true, data: new Blob([r.data], type ? { type } : undefined) }
    },
    writeBlob: async (name, blob) => {
      const buf = await blob.arrayBuffer()
      return ipcRenderer.invoke(`${prefix}-write-bytes`, name, buf)
    },

    readMarkdown:  (name)      => ipcRenderer.invoke(`${prefix}-read-markdown`, name),
    writeMarkdown: (name, doc) => ipcRenderer.invoke(`${prefix}-write-markdown`, name, doc),

    delete: (name)    => ipcRenderer.invoke(`${prefix}-delete`, name),
    exists: (name)    => ipcRenderer.invoke(`${prefix}-exists`, name),
    list:   (subpath) => ipcRenderer.invoke(`${prefix}-list`, subpath || defaultList),
  }
}

const data = makeApi('data')
const fs   = makeApi('fs')

contextBridge.exposeInMainWorld('browser', {
  navigate:   (url) => ipcRenderer.invoke('navigate', url),
  back:       ()    => ipcRenderer.invoke('go-back'),
  forward:    ()    => ipcRenderer.invoke('go-forward'),
  getHistory:   ()  => ipcRenderer.invoke('get-history'),
  clearHistory: ()  => ipcRenderer.invoke('clear-history'),

  setOverlayVisible: (v) => ipcRenderer.invoke('set-overlay-visible', v),
  setLockGate: (active) => ipcRenderer.invoke('set-lock-gate', active),
  getOverlayState:   ()  => ipcRenderer.invoke('get-overlay-state'),
  onToggleOverlay: (cb) => { ipcRenderer.removeAllListeners('toggle-overlay'); ipcRenderer.on('toggle-overlay', cb) },
  onShowOverlay:   (cb) => { ipcRenderer.removeAllListeners('show-overlay'); ipcRenderer.on('show-overlay', cb) },
  onHideOverlay:   (cb) => { ipcRenderer.removeAllListeners('hide-overlay'); ipcRenderer.on('hide-overlay', cb) },
  onStateUpdate:   (cb) => { ipcRenderer.removeAllListeners('state-update'); ipcRenderer.on('state-update', (_e, state) => cb(state)) },
  onToast:         (cb) => { ipcRenderer.removeAllListeners('show-toast'); ipcRenderer.on('show-toast', (_e, msg) => cb(msg)) },
  onShowSettings:  (cb) => { ipcRenderer.removeAllListeners('show-settings'); ipcRenderer.on('show-settings', cb) },
  onSourceChanged: (cb) => { ipcRenderer.removeAllListeners('source-changed'); ipcRenderer.on('source-changed', cb) },
  reloadUI:        (restoreView) => ipcRenderer.invoke('reload-ui', restoreView),

  getSettings:     ()    => ipcRenderer.invoke('get-settings'),
  saveSettings:    (s)   => ipcRenderer.invoke('save-settings', s),
  setWindowSize:   (w, h) => ipcRenderer.invoke('set-window-size', w, h),
  getUpdateStatus: ()    => ipcRenderer.invoke('get-update-status'),
  prepareUpdate:   ()    => ipcRenderer.invoke('prepare-update'),
  finalizeUpdate:  ()    => ipcRenderer.invoke('finalize-update'),
  listPlugins: () => ipcRenderer.invoke('list-plugins'),
  openPluginsDir: () => ipcRenderer.invoke('open-plugins-dir'),
  updatePlugin: (id, change) => ipcRenderer.invoke('update-plugin', id, change),
  onPluginsChanged: cb => {
    const listener = () => cb()
    ipcRenderer.on('plugins-changed', listener)
    return () => { ipcRenderer.removeListener('plugins-changed', listener) }
  },
  getSiteRules:    ()    => ipcRenderer.invoke('get-site-rules'),
  saveSiteRules:   (c)   => ipcRenderer.invoke('save-site-rules', c),
  openSiteRuleDir: (f)   => ipcRenderer.invoke('open-site-rule-dir', f),
  openSitesConfig: ()    => ipcRenderer.invoke('open-sites-config'),
  openSitesDir:    ()    => ipcRenderer.invoke('open-sites-dir'),
  openPath:        (p)   => ipcRenderer.invoke('open-path', p),
  resetUI:         ()    => ipcRenderer.invoke('reset-ui'),
  isDefaultBrowser: ()   => ipcRenderer.invoke('is-default-browser'),
  setDefaultBrowser: ()  => ipcRenderer.invoke('set-default-browser'),
  getUIPaths:      ()    => ipcRenderer.invoke('get-ui-paths'),

  // App (shell) auto-update
  checkForAppUpdate:  () => ipcRenderer.invoke('check-for-app-update'),
  downloadAppUpdate:  () => ipcRenderer.invoke('download-app-update'),
  installAppUpdate:   () => ipcRenderer.invoke('install-app-update'),
  getAppUpdateState:  () => ipcRenderer.invoke('get-app-update-state'),
  onAppUpdateState: (cb) => {
    const listener = (_e, state) => cb(state)
    ipcRenderer.on('app-update-state', listener)
    return () => { ipcRenderer.removeListener('app-update-state', listener) }
  },
  getAppVersion:      () => ipcRenderer.invoke('get-app-version'),
  isDevMode:          () => ipcRenderer.invoke('is-dev-mode'),

  data,
  fs,
})

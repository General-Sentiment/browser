const { app, BrowserWindow, WebContentsView, ipcMain, nativeTheme, Menu, shell } = require('electron')
const { autoUpdater } = require('electron-updater')
const path = require('path')
const fs = require('fs')
const crypto = require('crypto')
const yaml = require('js-yaml')
const semver = require('semver')
const { createCatalog } = require('./plugins/catalog')
const { createSiteRules } = require('./plugins/site-rules')

// Buffer for URLs received before the app is ready
let pendingUrl = null

// macOS: open-url fires when the OS asks us to handle a URL
app.on('open-url', (event, url) => {
  event.preventDefault()
  if (!app.isReady()) {
    pendingUrl = url
    return
  }
  openUrlInBrowser(url)
})

function openUrlInBrowser(url) {
  // External URLs (Mail, other apps, x-callback) always get a fresh window
  // rather than clobbering whatever the user is currently looking at.
  // The window stays hidden until its overlay paints; see createWindowState.
  // Bring our app to the front so the new window comes up over the app that
  // handed us the URL, rather than underneath it.
  if (process.platform === 'darwin') app.focus({ steal: true })
  openNewWindow(url)
}

// ── Paths ──────────────────────────────────────────────────────────────────────
const HOME = app.getPath('home')
const LEGACY_DATA_DIR = path.join(HOME, '.browser')
const DATA_DIR = path.join(HOME, '.general-browser')
const PLUGINS_DIR = path.join(DATA_DIR, 'plugins')
const SITES_DIR = path.join(DATA_DIR, 'sites')
const USER_UI_DIR = path.join(DATA_DIR, 'ui')
const LEGACY_SOURCES_DIR = path.join(DATA_DIR, 'sources')
const SETTINGS_PATH = path.join(DATA_DIR, 'settings.yml')
const HISTORY_PATH = path.join(DATA_DIR, 'history.json')
const MANIFEST_PATH = path.join(DATA_DIR, 'ui-manifest.json')
const PENDING_UPDATE_PATH = path.join(DATA_DIR, 'pending-update.yml')
const UPDATE_MD_PATH = path.join(DATA_DIR, 'UPDATE.md')
const WINDOW_STATE_PATH = path.join(DATA_DIR, 'window-state.json')
const ROOT_AGENTS_PATH = path.join(DATA_DIR, 'AGENTS.md')
const SITES_AGENTS_PATH = path.join(SITES_DIR, 'AGENTS.md')
const UI_AGENTS_PATH = path.join(USER_UI_DIR, 'AGENTS.md')
const BUILTIN_UI = path.join(__dirname, 'ui')
const BUILTIN_SITES = path.join(__dirname, 'sites')

// ── Settings ───────────────────────────────────────────────────────────────────
const DEFAULT_SETTINGS_YML = `# ~/.general-browser/settings.yml

# Start page (blank if omitted)
# home: https://example.com

# Default search engine ($s = search terms)
search: https://www.google.com/search?q=$s

# Color mode: system, light, or dark
# color_mode: system
`

const ROOT_AGENTS_MD = `# General Browser: User Data

This directory holds your General Browser configuration, site rules, and the browser's UI source. Everything is fully modifiable.

## Structure

- [ui/](ui/AGENTS.md): the browser's overlay UI (address bar, settings). Edit freely.
- [sites/](sites/AGENTS.md): site rules. Custom CSS/JS injected into pages by URL pattern.
- \`settings.yml\`: browser preferences (start page, search engine, color mode).
- \`history.json\`: recent browsing history (up to 1000 entries).
- \`window-state.json\`: last window size and position.
- \`ui-manifest.json\`: baseline hashes of UI files, used to detect upstream changes.
- \`UPDATE.md\` / \`pending-update.yml\`: present only when an upstream UI update is ready to merge.

When editing anything in this directory, read the AGENTS.md in the relevant subdirectory first.

## Applying Updates (/update-ui)

When \`UPDATE.md\` appears in this directory, the browser's built-in UI has changed upstream. \`UPDATE.md\` itself contains the new content for each changed file as a fenced code block under a \`## File: <path> (<status>)\` heading. A machine-readable companion is written to \`pending-update.yml\`:

\`\`\`yaml
from_version: 0.0.8
source_dir: /path/to/~/.general-browser/ui
files:
  - path: app.js
    status: modified
    user_modified: true
\`\`\`

For each entry, apply the embedded content to \`ui/<path>\` in this directory. Do not look inside the app bundle; everything you need is in \`UPDATE.md\`.

### For files the user has NOT modified (\`user_modified: false\`)

- **modified**: replace \`ui/<path>\` with the embedded content. Safe to overwrite.
- **added**: write the embedded content to a new \`ui/<path>\`.
- **deleted**: delete \`ui/<path>\` (no content block is included).

### For files the user HAS modified (\`user_modified: true\`)

Read both \`ui/<path>\` (the user's current version) and the embedded block (the new upstream version). Merge upstream changes in while preserving customizations.

- User changes always take priority.
- If both sides changed the same region, keep the user's version and add a comment noting what upstream intended.
- If upstream deleted it but the user modified it, keep the user's file with a comment.

After applying, tell the user to click "Mark as Resolved" in browser Settings. This re-baselines the manifest and removes \`UPDATE.md\`.
`

const SITES_AGENTS_MD = `# Site Rules

This directory holds site rules: custom CSS and JS that General Browser injects into pages matched by URL pattern.

## sites.yaml

Rules live in \`sites.yaml\`:

\`\`\`yaml
rules:
  - name: YouTube
    enabled: true
    matches:
      - "*://www.youtube.com/*"
    css:
      - sites/youtube/style.css
    js:
      - sites/youtube/script.js
\`\`\`

- \`matches\` use glob patterns; \`*\` matches any characters.
- \`css\` / \`js\` paths are relative to \`~/.general-browser/\` (so they begin with \`sites/\`).
- CSS is injected after page load. Use \`!important\` to override site styles.
- JS runs in the page's main world with full DOM access.
- Use \`ctx.on(target, event, handler)\` for managed listeners, including SPA navigation.
- Use \`ctx.effect(() => cleanup)\` or \`ctx.onDispose(cleanup)\` for other resources.
- Cleanup runs when a rule is disabled, replaced, or stops matching the URL.
- Prefer CSS-only solutions when possible.

## Adding or editing a rule

1. Read \`sites.yaml\` to check whether a rule for the site already exists.
2. If not, create \`<sitename>/style.css\` and/or \`script.js\` in this directory.
3. Add an entry to \`sites.yaml\` with the correct matches and file paths.
4. If the rule exists, edit its CSS/JS files in place.

Changes are picked up automatically — no restart needed.
`

const UI_AGENTS_MD = `# Browser UI

This directory holds the browser's overlay UI source. The app loads these files directly. Edit them and reload the overlay (Cmd+R while Cmd+K is open) to see changes.

## Structure

\`\`\`
index.html     Shell
app.js         Preact overlay app (address bar, history)
settings.js    Settings view
error.html     Error page for failed loads
style.css      Styles (light/dark, oklch)
lib/           Vendored Preact + htm + hooks
\`\`\`

- No build step, no transpiler. Plain ES modules using Preact + htm.
- Use the \`html\` tagged template literal (htm) instead of JSX.
- Keep it small.

## Persisting feature state

Two CRUD namespaces. Same surface. Different scope. Page webviews have no preload, so no access to either.

- \`window.browser.data.*\` is scoped to \`~/.general-browser/\`. Relative paths only. Absolute paths and \`..\` traversal are rejected. Use for app-managed state: bookmarks, reading lists, saved images, annotations.
- \`window.browser.fs.*\` is unscoped. Accepts absolute paths and \`~/…\`. Relative paths are rejected. Use when a feature needs files outside the data dir: an Obsidian vault, Desktop, an external project.

Every call returns \`{ ok, data?, error? }\`. No throws.

\`\`\`js
// App state
await window.browser.data.writeJSON('bookmarks.json', [{ url, title }])
const { ok, data } = await window.browser.data.readJSON('bookmarks.json')

// Binary (images, PDFs, etc.)
const res = await fetch(iconUrl)
await window.browser.data.writeBlob('bookmarks/icons/foo.png', await res.blob())
const { data: blob } = await window.browser.data.readBlob('bookmarks/icons/foo.png', 'image/png')
img.src = URL.createObjectURL(blob)

// Markdown with YAML frontmatter, anywhere on disk
await window.browser.fs.writeMarkdown('~/Notes/2026-04-19.md', {
  frontmatter: { title: 'Today', tags: ['log'] },
  body: '# Today\\n\\nNotes…\\n',
})
const { data: doc } = await window.browser.fs.readMarkdown('~/Notes/2026-04-19.md')
// doc.frontmatter -> { title: 'Today', tags: ['log'] }
// doc.body        -> '# Today\\n\\nNotes…\\n'

// Misc
await window.browser.data.list('bookmarks/icons')   // [{ name, isDirectory }, …]
await window.browser.fs.list('~/Notes')
await window.browser.data.exists('bookmarks.json')
await window.browser.data.delete('bookmarks.json')
\`\`\`

Full surface on each namespace: \`read\`, \`write\`, \`readJSON\`, \`writeJSON\`, \`readBytes\`, \`writeBytes\`, \`readBlob\`, \`writeBlob\`, \`readMarkdown\`, \`writeMarkdown\`, \`delete\`, \`exists\`, \`list\`.

\`readMarkdown\` parses a leading \`---\`-fenced YAML block. Files with no fence read as \`{ frontmatter: {}, body: <file> }\`. \`writeMarkdown({ frontmatter, body })\` emits the fence only when \`frontmatter\` has keys. Round-trips through js-yaml, so comments inside the YAML are not preserved.

\`delete\` moves the path to the OS trash (macOS Trash, Windows Recycle Bin, Linux trash) so mistakes are recoverable. Missing paths succeed silently.

When the app updates and upstream UI files change, the parent directory's AGENTS.md describes the merge flow.
`

function writeIfMissing(name, contents) {
  if (!dataExists(name)) dataWrite(name, contents)
}

function migrateLegacyDataDir() {
  // One-time move from ~/.browser to ~/.general-browser
  if (fs.existsSync(LEGACY_DATA_DIR) && !fs.existsSync(DATA_DIR)) {
    try {
      fs.renameSync(LEGACY_DATA_DIR, DATA_DIR)
    } catch {
      // Fall through — we'll just create a fresh data dir
    }
  }
}

function migrateSourcesLayout() {
  // One-time migration from the old ~/.general-browser/sources/ layout.
  // Previously the UI was only present after "ejecting" and lived at sources/ui.
  // Now it always lives at ~/.general-browser/ui/.
  if (!fs.existsSync(LEGACY_SOURCES_DIR)) return

  const legacyUI = path.join(LEGACY_SOURCES_DIR, 'ui')
  if (fs.existsSync(legacyUI) && !fs.existsSync(USER_UI_DIR)) {
    try { fs.renameSync(legacyUI, USER_UI_DIR) } catch {}
  }
  const legacyUpdateMd = path.join(LEGACY_SOURCES_DIR, 'UPDATE.md')
  if (fs.existsSync(legacyUpdateMd) && !fs.existsSync(UPDATE_MD_PATH)) {
    try { fs.renameSync(legacyUpdateMd, UPDATE_MD_PATH) } catch {}
  }
  // Drop the legacy sources/AGENTS.md (content is now covered by the root and ui AGENTS.md).
  const legacyAgents = path.join(LEGACY_SOURCES_DIR, 'AGENTS.md')
  if (fs.existsSync(legacyAgents)) {
    try { fs.unlinkSync(legacyAgents) } catch {}
  }
  try { fs.rmdirSync(LEGACY_SOURCES_DIR) } catch {}

  // The old manifest stored paths with a "ui/" prefix (e.g. "ui/app.js").
  // Rewrite to flat paths so they line up with the new layout.
  if (dataExists('ui-manifest.json')) {
    try {
      const manifest = JSON.parse(dataReadText('ui-manifest.json'))
      if (manifest.files && Object.keys(manifest.files).some(k => k.startsWith('ui/'))) {
        const rewritten = {}
        for (const [k, v] of Object.entries(manifest.files)) {
          rewritten[k.startsWith('ui/') ? k.slice(3) : k] = v
        }
        manifest.files = rewritten
        dataWrite('ui-manifest.json', JSON.stringify(manifest, null, 2))
      }
    } catch {}
  }
}

function writeInitialManifest() {
  dataWrite('ui-manifest.json', JSON.stringify({
    baselined_at: new Date().toISOString(),
    builtin_version: require('./package.json').version,
    files: walkDir(BUILTIN_UI),
  }, null, 2))
}

function ensureDataDir() {
  migrateLegacyDataDir()
  fs.mkdirSync(DATA_DIR, { recursive: true })
  migrateSourcesLayout()
  // Seed disabled examples once. Never overwrite or restore removed plugins.
  if (!dataExists('plugins')) {
    copyDirRecursive(path.join(__dirname, 'examples/plugins'), PLUGINS_DIR)
  }

  // Seed sites/ from the built-in sites the first time we run.
  if (!dataExists('sites')) {
    copyDirRecursive(BUILTIN_SITES, SITES_DIR)
  } else {
    // Upgrade only byte-identical copies of the original seeded scripts.
    const originals = {
      'instagram/script.js': 'f7e3d67684e28e43f743c5b728cb4c7c3b30f9188617463e5a884c434acaa2fe',
      'youtube/script.js': 'e9ca87763f96998882cf29dbc301112bf0cc3b60efcd7c3c2f0acfc799a93c4e',
    }
    for (const [file, hash] of Object.entries(originals)) {
      const target = path.join(SITES_DIR, file)
      try {
        if (fs.existsSync(target) && hashFile(target) === hash) {
          dataWrite('sites/' + file, fs.readFileSync(path.join(BUILTIN_SITES, file), 'utf8'))
        }
      } catch (error) { console.warn('Could not migrate site rule', file, error) }
    }
  }

  // In packaged builds, the app reads the UI from ~/.general-browser/ui/.
  // Seed it from the bundle the first time we run. In dev runs we skip this;
  // the app reads directly from the repo's ui/ so edits render live.
  if (app.isPackaged) {
    if (!dataExists('ui')) {
      copyDirRecursive(BUILTIN_UI, USER_UI_DIR)
      writeInitialManifest()
    } else if (!dataExists('ui-manifest.json')) {
      // Directory survived a downgrade or a manual copy; baseline it now.
      writeInitialManifest()
    }
  }

  writeIfMissing('settings.yml', DEFAULT_SETTINGS_YML)
  writeIfMissing('AGENTS.md', ROOT_AGENTS_MD)
  writeIfMissing('sites/AGENTS.md', SITES_AGENTS_MD)
  if (dataExists('ui')) writeIfMissing('ui/AGENTS.md', UI_AGENTS_MD)

  // Stale flag files from a previous boot — clear them if there's nothing
  // pending anymore (e.g. the user already brought their copy in line with
  // the new built-in by hand).
  if (app.isPackaged && (dataExists('UPDATE.md') || dataExists('pending-update.yml'))) {
    try {
      if (!checkForUIUpdates().pending) {
        if (dataExists('UPDATE.md')) dataDelete('UPDATE.md')
        if (dataExists('pending-update.yml')) dataDelete('pending-update.yml')
        writeInitialManifest()
      }
    } catch {}
  }
}

function loadSettings() {
  try {
    const loaded = yaml.load(dataReadText('settings.yml')) || {}
    // Legacy: old installs stored a user-picked source_dir in settings.yml
    if (loaded.source_dir !== undefined) delete loaded.source_dir
    return loaded
  } catch {
    return {}
  }
}

// ── Shared state ───────────────────────────────────────────────────────────────
let history = []
let settings = {}
let lastWindowBounds = null
const visibleButtonPosition = { x: 16, y: 15 }
const windows = new Map()  // webContentsId -> WindowState

function loadWindowState() {
  try { return JSON.parse(dataReadText('window-state.json')) } catch { return null }
}

function saveWindowState(bounds) {
  lastWindowBounds = bounds
  dataWrite('window-state.json', JSON.stringify(bounds))
}

function loadHistory() {
  try { return JSON.parse(dataReadText('history.json')) } catch { return [] }
}

function saveHistory() {
  dataWrite('history.json', JSON.stringify(history.slice(0, 1000), null, 2))
}

function addToHistory(url, title) {
  history = history.filter(h => h.url !== url)
  history.unshift({ url, title, time: Date.now() })
  history = history.slice(0, 1000)
  saveHistory()
}

// ── UI resolution ──────────────────────────────────────────────────────────────
// Packaged builds read the UI from ~/.general-browser/ui/ (the user's working
// copy, seeded from the bundle on first launch). Dev runs read directly from
// the repo's ui/ so source edits render live without a sync step.
function getUIPath() {
  return app.isPackaged ? USER_UI_DIR : BUILTIN_UI
}

function getSitesPath() {
  return SITES_DIR
}

function getSitesConfigPath() {
  const custom = path.join(SITES_DIR, 'sites.yaml')
  if (fs.existsSync(custom)) return custom
  return path.join(BUILTIN_SITES, 'sites.yaml')
}

function hashFile(filePath) {
  const data = fs.readFileSync(filePath)
  return crypto.createHash('sha256').update(data).digest('hex')
}

function walkDir(dir, prefix = '') {
  const results = {}
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? prefix + '/' + entry.name : entry.name
    if (entry.isDirectory()) {
      Object.assign(results, walkDir(path.join(dir, entry.name), rel))
    } else {
      results[rel] = hashFile(path.join(dir, entry.name))
    }
  }
  return results
}

function copyDirRecursive(src, dest) {
  fs.mkdirSync(dest, { recursive: true })
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name)
    const d = path.join(dest, entry.name)
    if (entry.isDirectory()) {
      copyDirRecursive(s, d)
    } else {
      fs.copyFileSync(s, d)
    }
  }
}

function checkForUIUpdates() {
  // In dev we're editing the source directly; there's nothing to "update."
  if (!app.isPackaged) return { pending: false }
  if (!dataExists('ui') || !dataExists('ui-manifest.json')) {
    return { pending: false }
  }
  try {
    const manifest = JSON.parse(dataReadText('ui-manifest.json'))
    const builtinHashes = walkDir(BUILTIN_UI)
    const files = []

    for (const [rel, hash] of Object.entries(builtinHashes)) {
      const manifestHash = manifest.files?.[rel]
      const userRel = 'ui/' + rel
      const userHash = dataExists(userRel) ? hashFile(resolveDataPath(userRel)) : null
      // Skip when the user's copy already matches the new built-in — nothing to merge.
      if (userHash === hash) continue
      if (!manifestHash) {
        files.push({ path: rel, status: 'added', user_modified: false })
      } else if (hash !== manifestHash) {
        const userModified = userHash !== null && userHash !== manifestHash
        files.push({ path: rel, status: 'modified', user_modified: userModified })
      }
    }

    for (const rel of Object.keys(manifest.files || {})) {
      if (!builtinHashes[rel]) {
        const userRel = 'ui/' + rel
        // Already removed locally — nothing to do.
        if (!dataExists(userRel)) continue
        const userModified = hashFile(resolveDataPath(userRel)) !== manifest.files[rel]
        files.push({ path: rel, status: 'deleted', user_modified: userModified })
      }
    }

    return { pending: files.length > 0, files }
  } catch {
    return { pending: false }
  }
}

function applyColorMode() {
  const mode = settings.color_mode || 'system'
  nativeTheme.themeSource = mode === 'light' ? 'light' : mode === 'dark' ? 'dark' : 'system'
}

function saveSettings(newSettings) {
  dataWrite('settings.yml', yaml.dump(newSettings))
  settings = newSettings
  applyColorMode()
}

// ── Site rules (user styles & scripts) ─────────────────────────────────────────
function loadSitesConfig() {
  try {
    if (dataExists('sites/sites.yaml')) {
      return yaml.load(dataReadText('sites/sites.yaml')) || { rules: [] }
    }
    return yaml.load(fs.readFileSync(path.join(BUILTIN_SITES, 'sites.yaml'), 'utf8')) || { rules: [] }
  } catch {
    return { rules: [] }
  }
}

function saveSitesConfig(config) {
  dataWrite('sites/sites.yaml', yaml.dump(config))
}

function readSiteFile(relativePath) {
  // Rule paths are relative to DATA_DIR (they begin with "sites/...").
  // Resolution chain: user's sites dir -> built-in (fallback for refs the user deleted).
  try {
    if (dataExists(relativePath)) return dataReadText(relativePath)
  } catch {}
  try {
    const builtin = path.join(__dirname, relativePath)
    if (fs.existsSync(builtin)) return fs.readFileSync(builtin, 'utf8')
  } catch {}
  return null
}

function refreshSiteRules() {
  for (const state of windows.values()) state.siteRules.refresh()
}

// ── Per-window state ───────────────────────────────────────────────────────────
// ── Keyboard shortcuts (per-webContents, not global) ───────────────────────
function registerShortcuts(contents, getState) {
  contents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.isComposing) return
    const state = getState()
    if (!state) return

    // Escape (no modifiers) closes the overlay on URL-loaded pages.
    // Handled in main so it works regardless of which element inside the
    // overlay renderer has focus. Blank-tab windows ignore it — there's no
    // page to fall back to.
    if (input.key === 'Escape' && !input.meta && !input.control && !input.shift && !input.alt) {
      // While the password gate is up, leave Escape to the overlay renderer.
      // It cancels the gate and restores the address bar rather than closing
      // the overlay out from under it.
      if (state.gateActive) return
      if (state.url && state.overlayVisible) {
        event.preventDefault()
        setOverlayVisibility(state, false)
      }
      return
    }

    if (!input.meta && !input.control) return
    const key = input.key?.toLowerCase()

    if (key === ',' && input.type === 'keyDown') {
      event.preventDefault()
      setOverlayVisibility(state, true, 'settings')
    } else if ((key === 'k' || key === 'l' || key === ';') && input.type === 'keyDown') {
      event.preventDefault()
      if (state.overlayView) state.overlayView.webContents.send('toggle-overlay')
    } else if ((key === 't' || key === 'n') && !input.shift && input.type === 'keyDown') {
      event.preventDefault()
      openNewWindow()
    } else if (key === 'r' && !input.shift && input.type === 'keyDown') {
      event.preventDefault()
      if (state.overlayVisible) {
        state.overlayView.webContents.reload()
      } else if (state.view?.webContents) {
        state.view.webContents.reload()
      }
    } else if (key === 'r' && input.shift && input.type === 'keyDown') {
      event.preventDefault()
      if (state.view?.webContents) state.view.webContents.reloadIgnoringCache()
    } else if (key === 'w' && !input.shift && input.type === 'keyDown') {
      event.preventDefault()
      state.win.close()
    } else if (key === '[' && !input.shift && input.type === 'keyDown') {
      event.preventDefault()
      if (state.view?.webContents.navigationHistory.canGoBack()) state.view.webContents.navigationHistory.goBack()
    } else if (key === ']' && !input.shift && input.type === 'keyDown') {
      event.preventDefault()
      if (state.view?.webContents.navigationHistory.canGoForward()) state.view.webContents.navigationHistory.goForward()
    }
  })
}

function createWindowState({ showOverlay = false } = {}) {
  const state = {
    win: null,
    overlayView: null,
    view: null,
    url: '',
    title: '',
    gateActive: false,
    overlayVisible: showOverlay,
  }

  // ── Window ─────────────────────────────────────────────────────────────────
  const saved = lastWindowBounds || loadWindowState()
  // Pick the final traffic-light position up front. Setting it via the
  // constructor alone is unreliable — macOS paints them at the default
  // position first and then our value "takes", causing a visible shift.
  const buttonPosition = showOverlay ? visibleButtonPosition : { x: -20, y: -20 }
  state.win = new BrowserWindow({
    width: saved?.width || 1200,
    height: saved?.height || 800,
    minWidth: 414,
    // Keep the window hidden until we've positioned it and the overlay has
    // loaded. Otherwise the OS paints it at the default position with our
    // backgroundColor, then we setPosition() and the overlay fades in on
    // top — which reads as a flash, especially when the app isn't frontmost.
    show: false,
    titleBarStyle: 'hidden',
    titleBarOverlay: false,
    windowButtonPosition: buttonPosition,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#000' : '#fff',
    icon: path.join(__dirname, 'assets', 'icon.png'),
  })
  state.win.setWindowButtonPosition(buttonPosition)

  // ── Page view ──────────────────────────────────────────────────────────────
  state.view = new WebContentsView({
    webPreferences: { contextIsolation: true, sandbox: true },
  })
  // Pages without an explicit background rely on the browser defaulting to white.
  // Keep the view white — but to avoid flashing white over the dark window before
  // anything has loaded, hold the view at zero bounds until it begins loading a
  // page. Until then the BrowserWindow's theme-matched background shows through.
  state.view.setBackgroundColor('#ffffff')
  state.view.setBounds({ x: 0, y: 0, width: 0, height: 0 })
  state.win.contentView.addChildView(state.view)
  state.view.webContents.once('did-start-loading', () => fitView(state, state.view))
  registerShortcuts(state.view.webContents, () => state)

  state.view.webContents.on('did-navigate', (_e, navUrl) => {
    state.url = navUrl
    state.title = state.view.webContents.getTitle() || navUrl
    addToHistory(navUrl, state.title)
    notifyUI(state)
  })
  state.siteRules = createSiteRules(state.view.webContents, loadSitesConfig, readSiteFile)
  state.view.webContents.on('did-fail-load', (_e, errorCode, errorDescription, validatedURL, isMainFrame) => {
    // ERR_ABORTED (-3) fires during normal navigation; ignore it.
    if (!isMainFrame || errorCode === -3) return
    const errorPage = path.join(getUIPath(), 'error.html')
    const params = new URLSearchParams({
      url: validatedURL || '',
      code: String(errorCode),
      desc: errorDescription || '',
    })
    state.view.webContents.loadURL('file://' + errorPage + '?' + params.toString())
  })
  state.view.webContents.on('did-navigate-in-page', (_e, navUrl, isMainFrame) => {
    if (!isMainFrame) return
    state.url = navUrl
    notifyUI(state)
  })
  state.view.webContents.on('page-title-updated', (_e, title) => {
    state.title = title
    notifyUI(state)
  })

  // ── Overlay ────────────────────────────────────────────────────────────────
  state.overlayView = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      allowFileAccessFromFileUrls: true,
    },
  })
  state.win.contentView.addChildView(state.overlayView)
  // Start the overlay at the right size up front. Starting at 0×0 and
  // resizing later leaves the WebContentsView not painting on macOS
  // (you end up staring at the window's backgroundColor). Blank-tab
  // windows get full bounds; URL-loaded windows get 0×0 since the page
  // view covers everything.
  if (showOverlay) {
    const wb = state.win.contentView.getBounds()
    state.overlayView.setBounds({ x: 0, y: 0, width: wb.width, height: wb.height })
  } else {
    state.overlayView.setBounds({ x: 0, y: 0, width: 0, height: 0 })
  }
  state.overlayView.webContents.loadFile(path.join(getUIPath(), 'index.html'))
  state.overlayView.setBackgroundColor('#00000000')

  registerShortcuts(state.overlayView.webContents, () => state)
  windows.set(state.overlayView.webContents.id, state)

  const saveBounds = debounce(() => {
    if (state.win && !state.win.isDestroyed()) saveWindowState(state.win.getBounds())
  }, 500)

  state.win.on('resize', () => {
    fitView(state, state.view)
    if (state.overlayVisible) fitOverlay(state)
    saveBounds()
  })

  state.win.on('move', saveBounds)

  state.win.on('focus', () => {
    // Restore keyboard focus without resetting the current overlay or draft.
    if (state.overlayVisible) {
      fitOverlay(state)
      state.overlayView.webContents.focus()
    } else {
      state.view.webContents.focus()
    }
  })

  const overlayWcId = state.overlayView.webContents.id

  state.win.on('close', () => {
    // BrowserWindow doesn't auto-destroy WebContentsView children added to
    // contentView. Their renderer processes keep running after the window
    // is gone, so the page stays mounted in the background (YouTube audio
    // continues, timers keep firing). Mute audio synchronously, detach the
    // view, and close the webContents before destruction.
    for (const v of [state.view, state.overlayView]) {
      const wc = v?.webContents
      if (!wc || wc.isDestroyed()) continue
      wc.setAudioMuted(true)
      try { state.win.contentView.removeChildView(v) } catch {}
      wc.close()
    }
  })

  state.win.on('closed', () => {
    windows.delete(overlayWcId)
    state.view = null
    state.overlayView = null
    state.win = null
  })

  state.overlayView.webContents.once('did-finish-load', () => {
    setTimeout(() => {
      // Reveal the window now that it's positioned and the overlay has
      // painted. show() also focuses, so a window opened from an external
      // app comes to front without a visible z-order flicker.
      if (state.win && !state.win.isDestroyed() && !state.win.isVisible()) {
        state.win.show()
      }
    }, 100)
  })

  return state
}

function fitView(state, view) {
  if (!state.win || !view || typeof view.setBounds !== 'function') return
  const bounds = state.win.contentView.getBounds()
  view.setBounds({ x: 0, y: 0, width: bounds.width, height: bounds.height })
}

function fitOverlay(state) {
  if (!state.win || !state.overlayView) return
  const bounds = state.win.contentView.getBounds()
  state.overlayView.setBounds({ x: 0, y: 0, width: bounds.width, height: bounds.height })
}

function notifyUI(state) {
  if (!state.overlayView) return
  state.overlayView.webContents.send('state-update', {
    url: state.url,
    title: state.title,
  })
}

// Single place that flips the overlay's visibility. Main is the authority:
// on a blank-tab window (no URL has been loaded), the overlay is always
// visible — the URL input is the only UI, so hiding it would strand the
// user with no way to type. Any caller asking to hide gets overridden.
function setOverlayVisibility(state, visible, view = 'main') {
  if (!state || !state.win || state.win.isDestroyed() || !state.overlayView) return
  if (!state.url) visible = true
  state.overlayVisible = visible
  if (visible) {
    fitOverlay(state)
    state.overlayView.webContents.focus()
    state.win.setWindowButtonPosition(visibleButtonPosition)
    state.overlayView.webContents.send(view === 'settings' ? 'show-settings' : 'show-overlay')
  } else {
    state.gateActive = false
    state.overlayView.setBounds({ x: 0, y: 0, width: 0, height: 0 })
    state.win.setWindowButtonPosition({ x: -20, y: -20 })
    state.overlayView.webContents.send('hide-overlay')
    state.view.webContents.focus()
  }
}

// ── Helpers ────────────────────────────────────────────────────────────────────
function stateFromEvent(event) {
  return windows.get(event.sender.id)
}

function focusedState() {
  for (const state of windows.values()) {
    if (state.win && state.win.isFocused()) return state
  }
  return windows.values().next().value || null
}

function openNewWindow(url) {
  const focused = BrowserWindow.getFocusedWindow()
  const target = url ?? settings.home ?? ''
  const state = createWindowState({ showOverlay: !target })
  if (focused) {
    const [x, y] = focused.getPosition()
    state.win.setPosition(x + 20, y + 20)
  } else if (lastWindowBounds) {
    state.win.setPosition(lastWindowBounds.x, lastWindowBounds.y)
  }
  if (target) {
    state.view.webContents.loadURL(target)
    state.url = target
  }
  return state
}

// ── IPC ────────────────────────────────────────────────────────────────────────
ipcMain.handle('navigate', (e, url) => {
  const state = stateFromEvent(e)
  if (!state) return
  let target = url.trim()
  if (!/^https?:\/\//i.test(target) && !target.includes('localhost')) {
    if (!target.includes(' ') && /^[a-z0-9-]+\.[a-z]{2,}/i.test(target)) {
      target = 'https://' + target
    } else {
      const searchUrl = (settings.search || 'https://www.google.com/search?q=$s')
      target = searchUrl.replace('$s', encodeURIComponent(target))
    }
  }
  state.view.webContents.loadURL(target)
  // Mark as loaded synchronously. did-navigate fires later, but the
  // blank-tab overlay lock keys off state.url — leaving it empty here
  // would re-assert the overlay the moment the renderer tries to hide
  // it after the user submits a URL.
  state.url = target
})

ipcMain.handle('go-back', (e) => {
  const state = stateFromEvent(e)
  if (!state) return
  if (state.view.webContents.navigationHistory.canGoBack()) state.view.webContents.navigationHistory.goBack()
})

ipcMain.handle('go-forward', (e) => {
  const state = stateFromEvent(e)
  if (!state) return
  if (state.view.webContents.navigationHistory.canGoForward()) state.view.webContents.navigationHistory.goForward()
})

ipcMain.handle('get-history', () => history)

ipcMain.handle('clear-history', () => {
  history = []
  saveHistory()
  return { ok: true, count: 0 }
})

// Pull on mount so reloads don't depend on IPC listeners being ready.
ipcMain.handle('get-overlay-state', (e) => {
  const state = stateFromEvent(e)
  if (!state) return null
  const view = state.restoreView || 'main'
  state.restoreView = null
  state.gateActive = false
  return { blankTab: !state.url, visible: state.overlayVisible, view, url: state.url, title: state.title }
})

ipcMain.handle('reload-ui', (e, restoreView) => {
  const state = stateFromEvent(e)
  if (!state?.overlayView) return
  state.restoreView = restoreView
  if (!state.overlayVisible) state.overlayView.setBounds({ x: 0, y: 0, width: 0, height: 0 })
  state.overlayView.webContents.loadFile(path.join(getUIPath(), 'index.html'))
})

ipcMain.handle('set-overlay-visible', (e, visible) => {
  setOverlayVisibility(stateFromEvent(e), visible)
})

// The overlay tells us when its password gate is showing so the Escape
// shortcut above can defer to the renderer instead of hiding the overlay.
ipcMain.handle('set-lock-gate', (e, active) => {
  const state = stateFromEvent(e)
  if (state) state.gateActive = !!active
})

ipcMain.handle('get-settings', () => settings)

ipcMain.handle('save-settings', (e, newSettings) => {
  saveSettings(newSettings)
})

ipcMain.handle('set-window-size', (e, width, height) => {
  const state = stateFromEvent(e)
  if (!state?.win || state.win.isDestroyed()) return { success: false, error: 'no window' }
  const w = Math.round(Number(width))
  const h = Math.round(Number(height))
  if (!Number.isFinite(w) || !Number.isFinite(h) || w < 320 || h < 200 || w > 8192 || h > 8192) {
    return { success: false, error: 'invalid dimensions' }
  }
  state.win.setSize(w, h, true)
  return { success: true }
})

ipcMain.handle('get-update-status', () => checkForUIUpdates())

ipcMain.handle('prepare-update', () => {
  const status = checkForUIUpdates()
  if (!status.pending) return { success: false, error: 'No updates' }
  const version = require('./package.json').version
  const lines = [
    '# Pending Update',
    '',
    `Generated: ${new Date().toISOString()}`,
    `Version: ${version}`,
    `Local UI: ${USER_UI_DIR}`,
    '',
    'The new upstream content for each changed file is embedded below as a fenced code block. Merge each block into `ui/<path>` in this directory, preserving any local customizations.',
    '',
    '## Changed Files',
    '',
    '| File | Status | You Modified |',
    '|------|--------|--------------|',
  ]
  for (const f of status.files) {
    lines.push(`| ${f.path} | ${f.status} | ${f.user_modified ? 'yes' : 'no'} |`)
  }
  lines.push('', '## How to apply', '', 'Run `/update-ui` in Claude Code from this directory, or apply manually:')
  lines.push('- **modified, user_modified=no**: replace `ui/<path>` with the embedded content.')
  lines.push('- **modified, user_modified=yes**: merge the embedded content into `ui/<path>`. User changes win on conflicts.')
  lines.push('- **added**: write the embedded content to `ui/<path>`.')
  lines.push('- **deleted**: remove `ui/<path>`.')
  lines.push('', 'After applying, click "Mark as Resolved" in browser settings.', '')

  for (const f of status.files) {
    const header = `## File: ${f.path} (${f.status}${f.user_modified ? ', user-modified' : ''})`
    lines.push('---', '', header, '')
    if (f.status === 'deleted') {
      lines.push(`Removed upstream. Delete \`ui/${f.path}\` from this directory.`, '')
      continue
    }
    const builtinPath = path.join(BUILTIN_UI, f.path)
    let content
    try { content = fs.readFileSync(builtinPath, 'utf8') } catch (err) {
      lines.push(`Could not read upstream content: ${err.message}`, '')
      continue
    }
    const matches = content.match(/`{3,}/g) || []
    const longest = matches.reduce((n, s) => Math.max(n, s.length), 2)
    const fence = '`'.repeat(longest + 1)
    const lang = ({ js: 'js', mjs: 'js', css: 'css', html: 'html', htm: 'html', json: 'json', md: 'markdown', yml: 'yaml', yaml: 'yaml' })[path.extname(f.path).slice(1).toLowerCase()] || ''
    lines.push(fence + lang)
    lines.push(content.replace(/\n+$/, ''))
    lines.push(fence)
    lines.push('')
  }

  dataWrite('UPDATE.md', lines.join('\n'))
  dataWrite('pending-update.yml', yaml.dump({
    from_version: version,
    source_dir: USER_UI_DIR,
    files: status.files,
  }))
  return { success: true, path: UPDATE_MD_PATH }
})

ipcMain.handle('finalize-update', () => {
  try {
    writeInitialManifest()
    if (dataExists('pending-update.yml')) dataDelete('pending-update.yml')
    if (dataExists('UPDATE.md')) dataDelete('UPDATE.md')
    return { success: true }
  } catch (err) {
    return { success: false, error: err.message }
  }
})

// ── App (shell) auto-update IPC ──────────────────────────────────────────────
// Tracks the most recent updater state so freshly-opened settings windows can
// reflect a download that finished earlier in this session.
let appUpdateState = { status: 'idle' }

function broadcastAppUpdate(state) {
  appUpdateState = state
  for (const s of windows.values()) {
    const wc = s.overlayView?.webContents
    if (wc && !wc.isDestroyed()) wc.send('app-update-state', state)
  }
}

autoUpdater.on('update-available', (info) => {
  broadcastAppUpdate({ status: 'available', version: info?.version })
})
autoUpdater.on('update-not-available', () => {
  broadcastAppUpdate({ status: 'idle' })
})
autoUpdater.on('update-downloaded', (info) => {
  broadcastAppUpdate({ status: 'ready', version: info?.version })
})
autoUpdater.on('download-progress', (p) => {
  broadcastAppUpdate({ status: 'downloading', percent: p?.percent, version: appUpdateState.version })
})

ipcMain.handle('get-app-update-state', () => appUpdateState)

ipcMain.handle('check-for-app-update', async () => {
  if (!app.isPackaged) return { available: false, error: 'Updates disabled in dev mode' }
  try {
    const result = await autoUpdater.checkForUpdates()
    if (!result?.updateInfo) return { available: false }
    // Only treat the feed version as available if it's strictly newer.
    // The autoUpdater feed can publish older versions (e.g. while we're
    // running a freshly built local build) and we don't want to surface
    // those as "available" updates.
    const available = semver.gt(result.updateInfo.version, app.getVersion())
    if (available) broadcastAppUpdate({ status: 'available', version: result.updateInfo.version })
    else broadcastAppUpdate({ status: 'idle' })
    return { available, version: result.updateInfo.version, currentVersion: app.getVersion() }
  } catch (err) {
    return { available: false, error: err.message }
  }
})

ipcMain.handle('download-app-update', async () => {
  if (!app.isPackaged) return { success: false, error: 'Updates disabled in dev mode' }
  try {
    broadcastAppUpdate({ status: 'downloading', percent: 0, version: appUpdateState.version })
    await autoUpdater.downloadUpdate()
    return { success: true }
  } catch (err) {
    broadcastAppUpdate({ status: 'error', error: err.message })
    return { success: false, error: err.message }
  }
})

ipcMain.handle('install-app-update', () => {
  if (!app.isPackaged) return { success: false, error: 'Updates disabled in dev mode' }
  if (appUpdateState.status !== 'ready') {
    return { success: false, error: 'No update downloaded yet' }
  }
  // quitAndInstall can be a no-op if windows cancel close; force-close first.
  setImmediate(() => {
    for (const s of windows.values()) {
      try { s.win?.destroy() } catch {}
    }
    autoUpdater.quitAndInstall(false, true)
  })
  return { success: true }
})

ipcMain.handle('get-app-version', () => app.getVersion())
ipcMain.handle('is-dev-mode', () => !app.isPackaged)

const catalog = createCatalog({
  builtins: [{
    id: 'address-bar',
    name: 'Address bar',
    description: 'Show history suggestions, plugin commands, and the site lock button.',
    entry: './plugins/address-bar/index.js',
  }],
  list: dataList, exists: dataExists, read: dataReadText, write: dataWrite, resolve: resolveDataPath,
})

function notifyPluginsChanged() {
  for (const { overlayView } of windows.values()) {
    if (!overlayView.webContents.isDestroyed()) overlayView.webContents.send('plugins-changed')
  }
}

ipcMain.handle('list-plugins', () => catalog.discover())
ipcMain.handle('open-plugins-dir', () => shell.openPath(PLUGINS_DIR))
ipcMain.handle('update-plugin', (_e, id, change) => {
  catalog.update(id, change)
  notifyPluginsChanged()
})

ipcMain.handle('get-site-rules', () => loadSitesConfig())

ipcMain.handle('save-site-rules', (_e, config) => {
  saveSitesConfig(config)
  refreshSiteRules()
  return { success: true }
})

// In packaged builds, paths inside the .asar can't be opened by the OS.
// Resolve to the .asar.unpacked equivalent when needed.
function resolveForShell(p) {
  return p.replace(/\.asar([\\/])/, '.asar.unpacked$1')
}

ipcMain.handle('open-site-rule-dir', (_e, filePath) => {
  // Rule paths start with "sites/..." and are resolved against DATA_DIR
  const dir = path.dirname(path.resolve(DATA_DIR, filePath))
  shell.openPath(resolveForShell(dir))
})

ipcMain.handle('open-sites-config', () => {
  shell.showItemInFolder(resolveForShell(getSitesConfigPath()))
})

ipcMain.handle('open-sites-dir', () => {
  shell.openPath(resolveForShell(getSitesPath()))
})

ipcMain.handle('open-path', async (_e, p) => {
  const err = await shell.openPath(resolveForShell(p))
  if (err) console.error('open-path failed:', err, 'path:', p, 'resolved:', resolveForShell(p))
})

ipcMain.handle('reset-ui', () => {
  // Throw away local edits and re-seed ~/.general-browser/ui/ from the bundle.
  // Sites are left alone.
  if (!app.isPackaged) return { success: false, error: 'Not available in dev mode' }
  if (dataExists('ui')) dataDelete('ui')
  copyDirRecursive(BUILTIN_UI, USER_UI_DIR)
  writeInitialManifest()
  writeIfMissing('ui/AGENTS.md', UI_AGENTS_MD)
  if (dataExists('pending-update.yml')) dataDelete('pending-update.yml')
  if (dataExists('UPDATE.md')) dataDelete('UPDATE.md')
  startWatchers()
  for (const state of windows.values()) {
    if (state.overlayView) {
      state.overlayView.webContents.loadFile(path.join(getUIPath(), 'index.html'))
    }
  }
  return { success: true }
})

// ── Data directory CRUD (window.browser.data.*) ────────────────────────────
// Scoped to ~/.general-browser/. Path traversal and absolute paths are rejected.
// The overlay UI can read/write/list/delete anything inside the data dir;
// page webviews have no preload and so have no access to these handlers.
//
// These are also the primitives the browser itself uses for every read/write
// of user-data files (settings, history, site rules, manifest, etc.). User
// code and built-in code go through the same codepath by design: this is the
// basis of a plugin model where a user feature has the same access as the
// browser.
function resolveDataPath(name) {
  if (typeof name !== 'string' || name.length === 0) {
    throw new Error('path must be a non-empty string')
  }
  if (path.isAbsolute(name)) {
    throw new Error('path must be relative to ~/.general-browser/')
  }
  const abs = path.resolve(DATA_DIR, name)
  const rel = path.relative(DATA_DIR, abs)
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error('path escapes ~/.general-browser/')
  }
  return abs
}

function dataReadText(name) {
  return fs.readFileSync(resolveDataPath(name), 'utf8')
}

function dataReadBytes(name) {
  const buf = fs.readFileSync(resolveDataPath(name))
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
}

function dataWrite(name, content) {
  const abs = resolveDataPath(name)
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  if (typeof content === 'string') {
    fs.writeFileSync(abs, content, 'utf8')
    return
  }
  let buf
  if (content instanceof Uint8Array) buf = Buffer.from(content.buffer, content.byteOffset, content.byteLength)
  else if (content instanceof ArrayBuffer) buf = Buffer.from(content)
  else if (Buffer.isBuffer(content)) buf = content
  else throw new Error('write() expects a string, Uint8Array, ArrayBuffer, or Buffer')
  fs.writeFileSync(abs, buf)
}

function dataDelete(name) {
  fs.rmSync(resolveDataPath(name), { recursive: true, force: true })
}

function dataExists(name) {
  return fs.existsSync(resolveDataPath(name))
}

function dataList(name) {
  return fs.readdirSync(resolveDataPath(name || '.'), { withFileTypes: true })
    .map(e => ({ name: e.name, isDirectory: e.isDirectory() }))
}

function wrap(fn) {
  try { return { ok: true, data: fn() } } catch (err) { return { ok: false, error: err.message } }
}

// `delete` via the IPC surface moves items to the OS trash so plugins and
// users can recover mistakes. Internal callers (dataDelete / fsDelete) still
// hard-delete, which keeps transient plumbing like pending-update.yml out of
// the user's Trash.
async function trashPath(abs) {
  if (!fs.existsSync(abs)) return
  await shell.trashItem(abs)
}

// Frontmatter parsing stays on the main side because the preload runs
// sandboxed and can't require() js-yaml. `---`-fenced YAML at the top of
// the file, Jekyll/Hugo/Obsidian style. Files with no fence read as
// `{ frontmatter: {}, body: <file> }`; writing with an empty frontmatter
// emits no fence. Round-trips through js-yaml, so comments inside the
// YAML are not preserved.
const FM_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/

function parseMarkdown(text) {
  const m = FM_RE.exec(text)
  if (!m) return { frontmatter: {}, body: text }
  let frontmatter = {}
  try { frontmatter = yaml.load(m[1]) || {} } catch { frontmatter = {} }
  return { frontmatter, body: m[2] }
}

function stringifyMarkdown(doc) {
  const { frontmatter, body } = doc || {}
  const hasFm = frontmatter && typeof frontmatter === 'object' && Object.keys(frontmatter).length > 0
  const fence = hasFm ? `---\n${yaml.dump(frontmatter).trimEnd()}\n---\n` : ''
  return fence + (body ?? '')
}

ipcMain.handle('data-read',        (_e, name)      => wrap(() => dataReadText(name)))
ipcMain.handle('data-read-bytes',  (_e, name)      => wrap(() => dataReadBytes(name)))
ipcMain.handle('data-write',       (_e, name, t)   => wrap(() => { dataWrite(name, t); return null }))
ipcMain.handle('data-write-bytes', (_e, name, b)   => wrap(() => { dataWrite(name, b); return null }))
ipcMain.handle('data-read-markdown',  (_e, name)      => wrap(() => parseMarkdown(dataReadText(name))))
ipcMain.handle('data-write-markdown', (_e, name, doc) => wrap(() => { dataWrite(name, stringifyMarkdown(doc)); return null }))
ipcMain.handle('data-delete',      async (_e, name) => {
  try { await trashPath(resolveDataPath(name)); return { ok: true, data: null } }
  catch (err) { return { ok: false, error: err.message } }
})
ipcMain.handle('data-exists',      (_e, name)      => wrap(() => dataExists(name)))
ipcMain.handle('data-list',        (_e, prefix)    => wrap(() => dataList(prefix)))

// ── Filesystem CRUD (window.browser.fs.*) ──────────────────────────────────
// Unscoped. Accepts absolute paths and `~/` (expanded to the user's home).
// Relative paths are rejected. Use when a feature needs files outside the
// data dir: an Obsidian vault, Desktop, an external project. Same
// { ok, data?, error? } return shape and write/delete semantics as data.*.
function resolveFsPath(name) {
  if (typeof name !== 'string' || name.length === 0) {
    throw new Error('path must be a non-empty string')
  }
  let p = name
  if (p === '~') p = HOME
  else if (p.startsWith('~/')) p = path.join(HOME, p.slice(2))
  if (!path.isAbsolute(p)) {
    throw new Error('fs paths must be absolute (start with / or ~/)')
  }
  return path.normalize(p)
}

function fsReadText(name) {
  return fs.readFileSync(resolveFsPath(name), 'utf8')
}

function fsReadBytes(name) {
  const buf = fs.readFileSync(resolveFsPath(name))
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
}

function fsWrite(name, content) {
  const abs = resolveFsPath(name)
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  if (typeof content === 'string') {
    fs.writeFileSync(abs, content, 'utf8')
    return
  }
  let buf
  if (content instanceof Uint8Array) buf = Buffer.from(content.buffer, content.byteOffset, content.byteLength)
  else if (content instanceof ArrayBuffer) buf = Buffer.from(content)
  else if (Buffer.isBuffer(content)) buf = content
  else throw new Error('write() expects a string, Uint8Array, ArrayBuffer, or Buffer')
  fs.writeFileSync(abs, buf)
}

function fsDelete(name) {
  fs.rmSync(resolveFsPath(name), { recursive: true, force: true })
}

function fsExists(name) {
  return fs.existsSync(resolveFsPath(name))
}

function fsList(name) {
  return fs.readdirSync(resolveFsPath(name), { withFileTypes: true })
    .map(e => ({ name: e.name, isDirectory: e.isDirectory() }))
}

ipcMain.handle('fs-read',        (_e, n)    => wrap(() => fsReadText(n)))
ipcMain.handle('fs-read-bytes',  (_e, n)    => wrap(() => fsReadBytes(n)))
ipcMain.handle('fs-write',       (_e, n, t) => wrap(() => { fsWrite(n, t); return null }))
ipcMain.handle('fs-write-bytes', (_e, n, b) => wrap(() => { fsWrite(n, b); return null }))
ipcMain.handle('fs-read-markdown',  (_e, n)      => wrap(() => parseMarkdown(fsReadText(n))))
ipcMain.handle('fs-write-markdown', (_e, n, doc) => wrap(() => { fsWrite(n, stringifyMarkdown(doc)); return null }))
ipcMain.handle('fs-delete',      async (_e, n) => {
  try { await trashPath(resolveFsPath(n)); return { ok: true, data: null } }
  catch (err) { return { ok: false, error: err.message } }
})
ipcMain.handle('fs-exists',      (_e, n)    => wrap(() => fsExists(n)))
ipcMain.handle('fs-list',        (_e, p)    => wrap(() => fsList(p)))

// The bundle declares the schemes it supports. Request ownership only on a
// Settings button click, since the request can trigger a macOS confirmation.
const webSchemes = ['https', 'http']
ipcMain.handle('is-default-browser', () =>
  webSchemes.every(scheme => app.isDefaultProtocolClient(scheme)))

ipcMain.handle('set-default-browser', async () => {
  if (!app.isPackaged) {
    // Never register the development Electron executable as the browser.
    if (process.platform === 'darwin') {
      await shell.openExternal('x-apple.systempreferences:com.apple.Desktop-Settings.extension?Defaults')
    }
    return
  }
  for (const scheme of webSchemes) {
    if (!app.isDefaultProtocolClient(scheme)) app.setAsDefaultProtocolClient(scheme)
  }
})

ipcMain.handle('get-ui-paths', () => ({
  builtin: BUILTIN_UI,
  active: getUIPath(),
  user: USER_UI_DIR,
  dataDir: DATA_DIR,
  isDev: !app.isPackaged,
}))

// ── Catch-all: redirect window.open into a new window ───────────────────────
app.on('web-contents-created', (_event, contents) => {
  contents.setWindowOpenHandler(({ url: targetUrl }) => {
    if (targetUrl) openNewWindow(targetUrl)
    return { action: 'deny' }
  })
})

// ── Live-reload watcher ─────────────────────────────────────────────────────
let watchers = []

function stopWatchers() {
  for (const w of watchers) w.close()
  watchers = []
}

function startWatchers() {
  stopWatchers()
  const dirs = [{ dir: PLUGINS_DIR, type: 'plugins' }]
  const uiPath = getUIPath()
  const sitesPath = getSitesPath()
  if (uiPath) dirs.push({ dir: uiPath, type: 'ui' })
  if (sitesPath) dirs.push({ dir: sitesPath, type: 'sites' })

  for (const { dir, type } of dirs) {
    if (!fs.existsSync(dir)) continue
    try {
      const watcher = fs.watch(dir, { recursive: true }, debounce(() => {
        if (type === 'ui') {
          for (const state of windows.values()) {
            if (!state.overlayView) continue
            // If the overlay isn't fully shown, position a small region for the toast
            const winBounds = state.win.contentView.getBounds()
            if (!state.overlayVisible) {
              const toastW = 250, toastH = 64
              state.overlayView.setBounds({
                x: winBounds.width - toastW,
                y: winBounds.height - toastH,
                width: toastW,
                height: toastH,
              })
            }
            state.overlayView.webContents.send('source-changed')
          }
        } else if (type === 'plugins') {
          notifyPluginsChanged()
        } else {
          refreshSiteRules()
        }
      }, 300))
      watchers.push(watcher)
    } catch {}
  }
}

function debounce(fn, ms) {
  let timer
  return (...args) => {
    clearTimeout(timer)
    timer = setTimeout(() => fn(...args), ms)
  }
}

// ── App lifecycle ──────────────────────────────────────────────────────────────
app.whenReady().then(() => {
  // Remove default menu so its accelerators (Cmd+N, etc.) don't intercept our shortcuts
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu' },
    {
      label: 'File',
      submenu: [
        { label: 'New Window', accelerator: 'CmdOrCtrl+N', click: () => openNewWindow() },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        {
          label: 'Address Bar',
          accelerator: 'CmdOrCtrl+K',
          click: () => {
            const state = focusedState()
            if (state?.overlayView) state.overlayView.webContents.send('toggle-overlay')
          },
        },
        {
          label: 'Settings',
          accelerator: 'CmdOrCtrl+,',
          click: () => {
            const state = focusedState()
            if (state) setOverlayVisibility(state, true, 'settings')
          },
        },
      ],
    },
  ]))
  ensureDataDir()
  settings = loadSettings()
  history = loadHistory()
  applyColorMode()
  startWatchers()

  // If the OS launched us to handle a URL (click from Mail etc.), open only
  // that window. Otherwise open a fresh home window.
  if (pendingUrl) {
    openNewWindow(pendingUrl)
    pendingUrl = null
  } else {
    openNewWindow()
  }

  // ── Auto-update (shell updates via GitHub Releases) ───────────────────────────
  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = false
  autoUpdater.logger = null

  autoUpdater.on('error', (err) => {
    console.error('Auto-update error:', err)
    broadcastAppUpdate({ status: 'error', error: err?.message || String(err) })
  })

  // Check on launch, then every 4 hours
  autoUpdater.checkForUpdates().catch(() => {})
  setInterval(() => autoUpdater.checkForUpdates().catch(() => {}), 4 * 60 * 60 * 1000)
})

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
app.on('activate', () => { if (windows.size === 0) openNewWindow() })

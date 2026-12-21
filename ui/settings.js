import { PluginSettings } from './plugins.js'
import { html, useState, useEffect } from './lib/preact.js'

function Setting({ title, hint, children }) {
  return html`
    <div class="settings-field">
      <div>
        <h3 class="settings-label">${title}</h3>
        ${hint && html`<p class="settings-hint">${hint}</p>`}
      </div>
      <div class="settings-actions">${children}</div>
    </div>
  `
}

export function SettingsView({ onBack, plugins }) {
  const [settings, setSettings] = useState(null)
  const [uiPaths, setUIPaths] = useState(null)
  const [liveUIStatus, setUpdateStatus] = useState(null)
  const [siteRules, setSiteRules] = useState(null)
  const [liveDefault, setIsDefault] = useState(null)
  const [historyCount, setHistoryCount] = useState(null)
  const [message, setMessage] = useState('')
  // { status: 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'error', version?, percent?, error? }
  const [liveUpdate, setAppUpdate] = useState({ status: 'idle' })
  const [appVersion, setAppVersion] = useState('')
  const [devMode, setDevMode] = useState(false)
  const [preview, setPreview] = useState({})
  const appUpdate = preview.appUpdate ?? liveUpdate
  const version = appUpdate.version ? `Version ${appUpdate.version}` : 'A new version'
  const pending = preview.pending ?? liveUIStatus?.pending
  const isDefault = preview.isDefault ?? liveDefault

  // editingSize: index of preset being edited, or 'new' for an unsaved add row, or null
  const [editingSize, setEditingSize] = useState(null)
  const [sizeDraft, setSizeDraft] = useState({ name: '', width: '', height: '' })
  const [lockDraft, setLockDraft] = useState('')
  const [lockSaved, setLockSaved] = useState(false)

  function refreshDefaultBrowser() {
    window.browser.isDefaultBrowser().then(setIsDefault)
  }

  function refresh() {
    window.browser.getSettings().then(setSettings)
    window.browser.getUIPaths().then(setUIPaths)
    window.browser.getUpdateStatus().then(setUpdateStatus)
    window.browser.getSiteRules().then(setSiteRules)
    refreshDefaultBrowser()
    window.browser.getHistory().then(h => setHistoryCount(h.length))
    window.browser.getAppVersion().then(setAppVersion)
    window.browser.isDevMode().then(setDevMode)
    window.browser.getAppUpdateState().then(s => { if (s) setAppUpdate(s) })
    window.browser.checkForAppUpdate().then(r => {
      if (r.available) setAppUpdate(u => u.status === 'ready' ? u : { status: 'available', version: r.version })
    })
  }

  useEffect(() => {
    refresh()
    const unsubscribe = window.browser.onAppUpdateState(setAppUpdate)
    window.addEventListener('focus', refreshDefaultBrowser)
    return () => {
      unsubscribe()
      window.removeEventListener('focus', refreshDefaultBrowser)
    }
  }, [])

  // Keep the password draft in sync with whatever's saved.
  useEffect(() => { setLockDraft(settings?.lock_password || '') }, [settings?.lock_password])

  const saveLockPassword = async () => {
    const updated = { ...settings, lock_password: lockDraft }
    await window.browser.saveSettings(updated)
    setSettings(updated)
    setLockSaved(true)
    setTimeout(() => setLockSaved(false), 1500)
  }

  const resetToDefault = async () => {
    const result = await window.browser.resetUI()
    if (result.success) {
      setMessage('Reset to defaults. Reloading...')
      refresh()
    } else {
      setMessage('Error: ' + (result.error || 'reset failed'))
    }
  }

  const toggleRule = async (i) => {
    const updated = { ...siteRules, rules: siteRules.rules.map((r, j) =>
      j === i ? { ...r, enabled: !r.enabled } : r
    )}
    await window.browser.saveSiteRules(updated)
    setSiteRules(updated)
  }

  const applyWindowSize = (preset) => {
    window.browser.setWindowSize(preset.width, preset.height)
  }

  const startEditSize = (i) => {
    const preset = settings.window_sizes[i]
    setSizeDraft({ name: preset.name || '', width: String(preset.width), height: String(preset.height) })
    setEditingSize(i)
  }

  const startAddSize = () => {
    setSizeDraft({ name: '', width: '', height: '' })
    setEditingSize('new')
  }

  const cancelEditSize = () => {
    setEditingSize(null)
    setSizeDraft({ name: '', width: '', height: '' })
  }

  const saveEditSize = async () => {
    const name = sizeDraft.name.trim()
    const width = Math.round(Number(sizeDraft.width))
    const height = Math.round(Number(sizeDraft.height))
    const list = [...(settings.window_sizes || [])]
    const entry = { name, width, height }
    if (editingSize === 'new') list.push(entry)
    else list[editingSize] = entry
    const updated = { ...settings, window_sizes: list }
    await window.browser.saveSettings(updated)
    setSettings(updated)
    cancelEditSize()
  }

  const deleteSize = async (i) => {
    const list = (settings.window_sizes || []).filter((_, j) => j !== i)
    const updated = { ...settings, window_sizes: list }
    await window.browser.saveSettings(updated)
    setSettings(updated)
    if (editingSize === i) cancelEditSize()
    else if (typeof editingSize === 'number' && editingSize > i) setEditingSize(editingSize - 1)
  }

  if (!settings || !uiPaths) return html`<div class="settings-view"><div class="settings-loading">Loading...</div></div>`

  const sizeEditor = editingSize !== null && html`
    <li>
      <form class="rule-item editing" onSubmit=${e => { e.preventDefault(); saveEditSize() }}
        onKeyDown=${e => { if (e.key === 'Escape') cancelEditSize() }}>
        <input class="size-input size-input-name" placeholder="Name" aria-label="Preset name"
          required pattern=".*\\S.*" autofocus value=${sizeDraft.name}
          onInput=${e => setSizeDraft({ ...sizeDraft, name: e.target.value })} />
        <input class="size-input size-input-dim" type="number" placeholder="W" aria-label="Width"
          required min="414" max="8192" value=${sizeDraft.width}
          onInput=${e => setSizeDraft({ ...sizeDraft, width: e.target.value })} />
        <span class="size-times">×</span>
        <input class="size-input size-input-dim" type="number" placeholder="H" aria-label="Height"
          required min="200" max="8192" value=${sizeDraft.height}
          onInput=${e => setSizeDraft({ ...sizeDraft, height: e.target.value })} />
        <button class="settings-btn size-action" type="submit">Save</button>
        <button class="settings-btn size-action" type="button" onClick=${cancelEditSize}>Cancel</button>
      </form>
    </li>
  `

  return html`
    <div class="settings-view">
      <div class="settings-header">
        <button class="settings-close" onClick=${onBack} aria-label="Close">
          <svg width="16" height="16" viewBox="0 0 20 20" fill="currentColor">
            <path d="M6.28 5.22a.75.75 0 0 0-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 1 0 1.06 1.06L10 11.06l3.72 3.72a.75.75 0 1 0 1.06-1.06L11.06 10l3.72-3.72a.75.75 0 0 0-1.06-1.06L10 8.94 6.28 5.22Z" />
          </svg>
        </button>
      </div>

      <div class="settings-body">
        <h1>Settings</h1>
        <p class="settings-subtitle">Manage your browsing preferences and customize General Browser.</p>

        ${(appUpdate.status !== 'idle' || pending) && html`<h2>Updates</h2>`}
        ${appUpdate.status === 'error' && html`
          <${Setting} title="Update failed" hint=${appUpdate.error || 'Browser couldn’t complete the update.'}>
            <button class="settings-btn" disabled=${preview.appUpdate !== undefined} onClick=${async () => {
              setAppUpdate({ status: 'checking' })
              const r = await window.browser.checkForAppUpdate()
              if (r.error) setAppUpdate({ status: 'error', error: r.error })
              else if (r.available) setAppUpdate({ status: 'available', version: r.version })
              else setAppUpdate({ status: 'idle' })
            }}>Retry</button>
          <//>
        `}
        ${appUpdate.status === 'checking' && html`
          <${Setting} title="Browser update" hint="Checking for updates…">
            <button class="settings-btn" disabled>Retry</button>
          <//>
        `}
        ${appUpdate.status === 'available' && html`
          <${Setting} title="Browser update available" hint=${version}>
            <button class="settings-btn" disabled=${preview.appUpdate !== undefined} onClick=${async () => {
              const result = await window.browser.downloadAppUpdate()
              if (!result.success) setAppUpdate({ status: 'error', error: result.error })
            }}>Update</button>
          <//>
        `}
        ${appUpdate.status === 'downloading' && html`
          <${Setting} title="Downloading update" hint=${version}>
            <span class="settings-hint">${appUpdate.percent == null ? 'Downloading…' : `${Math.round(appUpdate.percent)}%`}</span>
          <//>
        `}
        ${appUpdate.status === 'ready' && html`
          <${Setting} title="Browser update ready" hint=${`${version} will install when you restart Browser.`}>
            <button class="settings-btn" disabled=${preview.appUpdate !== undefined} onClick=${async () => {
              const r = await window.browser.installAppUpdate()
              if (r && !r.success) setAppUpdate({ status: 'error', error: r.error })
            }}>Restart to update</button>
          <//>
        `}
        ${pending && html`
          <${Setting} title="UI update available" hint=${html`Open <code>~/.general-browser</code> in your coding agent and ask it to merge the updated UI with your changes.`}>
            <button class="settings-btn" disabled=${preview.pending !== undefined} onClick=${async () => {
              await window.browser.prepareUpdate()
              window.browser.openPath(uiPaths.dataDir)
            }}>Open folder</button>
          <//>
        `}

        <h2>General</h2>
        <${Setting} title="Appearance" hint="Choose a color mode for the browser interface.">
          <select aria-label="Appearance" value=${settings.color_mode || 'system'}
            onChange=${async e => {
              const updated = { ...settings, color_mode: e.target.value }
              await window.browser.saveSettings(updated)
              setSettings(updated)
            }}>
            <option value="system">System</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        <//>
        <${Setting} title="Default browser" hint=${isDefault
          ? 'Links from other apps open in General Browser.'
          : 'Open links from other apps in General Browser.'
        }>
          ${isDefault
            ? html`<button class="settings-btn" disabled>Default</button>`
            : html`<button class="settings-btn" disabled=${preview.isDefault !== undefined} onClick=${async () => {
                await window.browser.setDefaultBrowser()
                setTimeout(refreshDefaultBrowser, 1000)
              }}>Set as default</button>`
          }
        <//>

        <h2>Privacy</h2>
        <${Setting} title="Site lock" hint=${html`Set a password to lock sites from the address bar. The password is stored in plain text in <code>settings.yml</code>, so use it only for casual privacy.`}>
          <input
            class="lock-password-input"
            type="password" aria-label="Site lock password"
            placeholder="No password set"
            value=${lockDraft}
            onInput=${e => setLockDraft(e.target.value)}
            onKeyDown=${e => { if (e.key === 'Enter') saveLockPassword() }}
          />
          <button
            class="settings-btn"
            onClick=${saveLockPassword}
            disabled=${lockDraft === (settings.lock_password || '')}
          >Save</button>
        <//>
        ${lockSaved && html`<div class="settings-message">Password saved.</div>`}
        <${Setting} title="Browsing history" hint=${historyCount === 0
          ? 'No browsing history.'
          : historyCount === 1
            ? '1 saved entry.'
            : `${historyCount ?? '—'} saved entries.`
        }>
          <button
            class="settings-btn"
            disabled=${!historyCount}
            onClick=${async () => {
              await window.browser.clearHistory()
              setHistoryCount(0)
            }}
          >Clear history</button>
        <//>

        <h2>Window size</h2>
        <${Setting} title="Presets" hint="Select a preset to resize this window.">
          <button class="settings-btn" onClick=${startAddSize} disabled=${editingSize === 'new'}>Add preset</button>
        <//>
        ${(settings.window_sizes?.length > 0 || editingSize === 'new')
          ? html`
            <ul class="rules-list">
              ${(settings.window_sizes || []).map((preset, i) => editingSize === i
                ? sizeEditor
                : html`
                  <li class="rule-item" onClick=${() => applyWindowSize(preset)}>
                    <span class="rule-info">
                      <span class="rule-name">${preset.name}</span>
                      <span class="rule-matches">${preset.width} × ${preset.height}</span>
                    </span>
                    <button class="size-icon-btn" onClick=${e => { e.stopPropagation(); startEditSize(i) }} aria-label=${`Edit ${preset.name}`}>
                      <svg width="16" height="16" viewBox="0 0 20 20" fill="currentColor">
                        <path d="m2.695 14.762-1.262 3.155a.5.5 0 0 0 .65.65l3.155-1.262a4 4 0 0 0 1.343-.886L17.5 5.501a2.121 2.121 0 0 0-3-3L3.58 13.419a4 4 0 0 0-.885 1.343Z" />
                      </svg>
                    </button>
                    <button class="size-icon-btn" onClick=${e => { e.stopPropagation(); deleteSize(i) }} aria-label=${`Delete ${preset.name}`}>
                      <svg width="16" height="16" viewBox="0 0 20 20" fill="currentColor">
                        <path fill-rule="evenodd" d="M8.75 1A2.75 2.75 0 0 0 6 3.75v.443c-.795.077-1.584.176-2.365.298a.75.75 0 1 0 .23 1.482l.149-.022.841 10.518A2.75 2.75 0 0 0 7.596 19h4.807a2.75 2.75 0 0 0 2.742-2.53l.841-10.52.149.023a.75.75 0 0 0 .23-1.482A41.03 41.03 0 0 0 14 4.193V3.75A2.75 2.75 0 0 0 11.25 1h-2.5ZM10 4c.84 0 1.673.025 2.5.075V3.75c0-.69-.56-1.25-1.25-1.25h-2.5c-.69 0-1.25.56-1.25 1.25v.325C8.327 4.025 9.16 4 10 4Z" clip-rule="evenodd" />
                      </svg>
                    </button>
                  </li>
                `
              )}
              ${editingSize === 'new' && sizeEditor}
            </ul>
          `
          : html`<div class="settings-value-default">No window size presets</div>`
        }

        <${PluginSettings} snapshot=${plugins} Setting=${Setting} />

        <h2>Site rules</h2>
        <${Setting} title="Custom styles and scripts" hint="Apply CSS and JavaScript to matching sites. Select a rule to open its folder.">
          <button class="settings-btn" onClick=${() => window.browser.openSitesDir()}>Open folder</button>
          <button class="settings-btn" onClick=${() => window.browser.openSitesConfig()}>Edit config</button>
        <//>
        ${siteRules?.rules?.length > 0
          ? html`
            <ul class="rules-list">
              ${siteRules.rules.map((rule, i) => html`
                <li class="rule-item ${rule.enabled ? '' : 'disabled'}" onClick=${() => {
                  const file = (rule.css?.[0] || rule.js?.[0])
                  if (file) window.browser.openSiteRuleDir(file)
                }}>
                  <span class="rule-info">
                    <span class="rule-name">${rule.name}</span>
                    <span class="rule-matches">${rule.matches.join(', ')}</span>
                  </span>
                  <button class="settings-switch" role="switch" aria-checked=${!!rule.enabled}
                    aria-label=${rule.name} onClick=${e => { e.stopPropagation(); toggleRule(i) }} />
                </li>
              `)}
            </ul>
          `
          : html`<div class="settings-value-default">No site rules configured</div>`
        }

        <h2>Interface</h2>
        <${Setting} title="UI source" hint=${html`
          ${uiPaths.isDev ? 'Edits to this folder appear live in development.' : 'Edit the files in this folder to customize the browser overlay.'}
          <code class="settings-value">${uiPaths.active}</code>
        `}>
          <button class="settings-btn" onClick=${() => window.browser.openPath(uiPaths.active)}>Open</button>
          ${!uiPaths.isDev && html`
            <button class="settings-btn" onClick=${resetToDefault}>Reset to default</button>
          `}
        <//>
        ${message && html`<div class="settings-message">${message}</div>`}

        ${devMode && html`
          <h2>Developer tools</h2>
          <div class="dev-tools">
            <p class="settings-hint">Preview changes until you close Settings.</p>

            <div class="dev-tools-group">
              <label class="dev-tools-label" for="preview-banner">App update status</label>
              <div class="settings-actions">
                <select id="preview-banner" value=${appUpdate.status} onChange=${e => {
                  const status = e.target.value
                  setPreview({ ...preview, appUpdate: { status, version: '1.0.0', percent: 50, error: 'No published versions on GitHub' } })
                }}>
                  <option value="idle">Hidden</option>
                  <option value="available">Available</option>
                  <option value="downloading">Downloading</option>
                  <option value="ready">Ready</option>
                  <option value="error">Failed</option>
                </select>
              </div>
            </div>

            <div class="dev-tools-group">
              <label class="dev-tools-label" for="preview-pending">UI update pending</label>
              <button id="preview-pending" class="settings-switch" role="switch" aria-checked=${!!pending}
                onClick=${() => setPreview({ ...preview, pending: !pending })} />
            </div>

            <div class="dev-tools-group">
              <label class="dev-tools-label" for="preview-default">Default browser</label>
              <button id="preview-default" class="settings-switch" role="switch" aria-checked=${!!isDefault}
                onClick=${() => setPreview({ ...preview, isDefault: !isDefault })} />
            </div>
          </div>
        `}

        <h2>About</h2>
        <details class="settings-details">
          <summary class="settings-details-summary">How to install updates</summary>
          <div class="settings-details-body">
            <p>When the built-in UI changes, open <code>~/.general-browser</code> in an AI coding agent:</p>
            <ul>
              <li><strong>Claude Code</strong>: run <code>/update-ui</code></li>
              <li><strong>Codex</strong>: ask it to merge upstream changes from the built-in UI</li>
              <li><strong>Any agent</strong>: point it at the directory and ask it to apply <code>UPDATE.md</code></li>
            </ul>
            <p>The agent diffs the built-in files against your copies and merges changes, preserving your modifications.</p>
          </div>
        </details>

        <div class="settings-footer">
          <a class="settings-footer-title" onClick=${(e) => { e.preventDefault(); window.browser.navigate('https://generalsentiment.co/browser'); onBack() }}>General Browser</a>
          <span class="settings-footer-credit">by <a onClick=${(e) => { e.preventDefault(); window.browser.navigate('https://generalsentiment.co'); onBack() }}>General Sentiment</a></span>
          ${appVersion && html`<span class="settings-footer-version">v${appVersion}</span>`}
        </div>
      </div>
    </div>
  `
}

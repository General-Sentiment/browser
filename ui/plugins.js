import { html, Component, useState, useEffect } from './lib/preact.js'
import { createPluginHost } from './lib/plugin-host.mjs'

function pluginData(id) {
  const prefix = 'plugin-data/' + id + '/'
  return Object.fromEntries(Object.entries(window.browser.data).map(([method, call]) => [
    method, (path = '', ...args) => {
      if (typeof path !== 'string' || /^[/\\]/.test(path) || path.split(/[/\\]/).includes('..')) {
        return Promise.resolve({ ok: false, error: 'Expected a relative plugin data path' })
      }
      return call(prefix + path, ...args)
    },
  ]))
}

export function usePlugins(page, navigate) {
  const [snapshot, setSnapshot] = useState({ plugins: [], commands: [] })
  useEffect(() => {
    const api = window.browser
    const host = createPluginHost()
    const contributions = new Map()
    let closed = false
    let revision = 0

    function plugin(info) {
      const { id, entry, preferences, requires } = info
      return {
        id, requires, version: JSON.stringify(info),
        async activate(ctx) {
          const module = await import(entry)
          if (typeof module.default?.activate !== 'function') throw Error('Expected a default export with activate(ctx)')
          let addressBar
          const commands = []
          const settings = []
          let active = true
          ctx.onDispose(() => { active = false })
          const context = {
            ...ctx, id, html, page, navigate, preferences, data: pluginData(id),
            addressBar(component) {
              if (typeof component !== 'function') throw Error('Expected an address bar component')
              addressBar = component
            },
            command(title, run) {
              if (typeof title !== 'string' || !title.trim() || typeof run !== 'function') {
                throw Error('Expected command(title, handler)')
              }
              commands.push({ title, plugin: info.name, run: () => active && run() })
            },
            settings(field) {
              if (typeof field?.title !== 'string' || !field.title.trim() ||
                  (field.hint != null && typeof field.hint !== 'string')) throw Error('Invalid setting label')
              if (typeof field.component === 'function') {
                settings.push(field)
                return
              }
              const { key, options } = field
              if (typeof key !== 'string' || !/^[a-z0-9][a-z0-9_-]*$/.test(key) ||
                  settings.some(s => s.key === key) || !['string', 'boolean'].includes(typeof field.default) ||
                  (options != null && (!Array.isArray(options) || !options.every(o => typeof o === 'string') ||
                    !options.includes(field.default)))) throw Error('Invalid setting: ' + key)
              const saved = preferences[key]
              const value = typeof saved === typeof field.default && (!options || options.includes(saved))
                ? saved : field.default
              settings.push({ ...field, value })
              return value
            },
          }
          const cleanup = await module.default.activate(context)
          contributions.set(id, { commands, settings, addressBar })
          // Don't wait for unrelated async plugins to finish before accepting input.
          if (id === 'address-bar' && !closed) setSnapshot(prev => ({ ...prev, addressBar }))
          ctx.onDispose(() => { contributions.delete(id) })
          return cleanup
        },
      }
    }

    async function refresh() {
      const current = ++revision
      try {
        const list = await api.listPlugins()
        if (closed || revision !== current) return
        const errors = await host.reconcile(list.filter(p => p.enabled && !p.error).map(plugin))
        if (closed || revision !== current) return
        const plugins = list.map(p => ({
          ...p, ...contributions.get(p.id), error: p.error || errors.get(p.id),
        }))
        const addressBar = plugins.find(p => p.addressBar)?.addressBar
        setSnapshot({ plugins, addressBar, commands: plugins.flatMap(p => p.commands || []) })
      } catch (error) {
        if (!closed && current === revision) setSnapshot(prev => ({ ...prev, error: error.message }))
      }
    }
    const unsubscribe = api.onPluginsChanged(refresh)
    const dispose = () => {
      closed = true
      unsubscribe()
      host.dispose()
    }
    window.addEventListener('pagehide', dispose, { once: true })
    refresh()
    return () => {
      window.removeEventListener('pagehide', dispose)
      dispose()
    }
  }, [])
  return snapshot
}

// Keep a broken custom control from taking down the entire Settings view.
class ControlBoundary extends Component {
  static getDerivedStateFromError() { return { failed: true } }
  render({ children }, { failed }) {
    return failed ? html`<span role="alert">Could not render control</span>` : children
  }
}

function Control({ field, plugin, update }) {
  const { value, title, component, options } = field
  const set = (key, value) => update(plugin.id, { key, value })
  const save = value => set(field.key, value)
  if (component) return html`
    <${ControlBoundary} key=${plugin.entry}>
      <${component} preferences=${plugin.preferences} set=${set} />
    <//>
  `
  if (typeof value === 'boolean') return html`
    <button class="settings-switch" role="switch" aria-label=${title}
      aria-checked=${value} onClick=${() => save(!value)} />
  `
  if (options) return html`
    <select aria-label=${title} value=${value} onChange=${e => save(e.target.value)}>
      ${options.map(option => html`<option value=${option}>${option}</option>`)}
    </select>
  `
  return html`
    <input class="settings-text-input" type="text" aria-label=${title}
      value=${value} onChange=${e => save(e.target.value)}
      onKeyDown=${e => { if (e.key === 'Enter' && !e.isComposing) e.target.blur() }} />
  `
}

export function PluginSettings({ snapshot, Setting }) {
  const [error, setError] = useState('')
  async function update(id, change) {
    setError('')
    try { await window.browser.updatePlugin(id, change) }
    catch (e) { setError(e.message) }
  }
  return html`
    <h2>Plugins</h2>
    <${Setting} title="Local plugins"
      hint="Only enable plugins you trust. They can access your files and browsing data. Type > in the address bar to find commands.">
      <button class="settings-btn" onClick=${() => window.browser.openPluginsDir()}>Open folder</button>
    <//>
    ${(error || snapshot.error) && html`<p role="alert" class="settings-message">${error || snapshot.error}</p>`}
    ${snapshot.plugins.map(p => html`
      <div key=${p.id}>
        <${Setting} title=${p.name} hint=${p.error || p.description || p.id}>
          <button class="settings-switch" role="switch" aria-label=${p.name}
            aria-checked=${p.enabled} disabled=${!p.enabled && !!p.error}
            onClick=${() => update(p.id, { enabled: !p.enabled })} />
        <//>
        ${p.settings?.map(field => html`
          <${Setting} key=${field.key || field.title} title=${field.title} hint=${field.hint}>
            <${Control} field=${field} plugin=${p} update=${update} />
          <//>
        `)}
      </div>
    `)}
  `
}

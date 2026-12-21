const yaml = require('js-yaml')
const { pathToFileURL } = require('node:url')
const { createHash } = require('node:crypto')

const validId = id => typeof id === 'string' && /^[a-z0-9][a-z0-9_-]*$/.test(id)

// Inspect metadata only. The overlay imports code after explicit activation.
function createCatalog({ list, exists, read, write, resolve, builtins = [] }) {
  function state(id) {
    if (!validId(id)) throw Error('Invalid plugin ID')
    const file = 'plugin-settings/' + id + '.json'
    return exists(file) ? JSON.parse(read(file)) : {}
  }

  function describe(id) {
    const base = 'plugins/' + id + '/'
    const plugin = { id, name: id, enabled: false }
    try {
      const config = state(id)
      plugin.enabled = config.enabled === true
      plugin.preferences = config.preferences || {}
      const manifest = yaml.load(read(base + 'plugin.yml'))
      if (!manifest || typeof manifest.name !== 'string' || !manifest.name.trim()) {
        throw Error('Expected a name in plugin.yml')
      }
      plugin.name = manifest.name
      plugin.description = typeof manifest.description === 'string' ? manifest.description : ''
      const requires = manifest.requires ?? []
      if (!Array.isArray(requires) || !requires.every(validId)) throw Error('Invalid requires list')
      plugin.requires = [...new Set(requires)]
      const entry = base + 'index.js'
      if (!exists(entry)) throw Error('Missing index.js')
      if (plugin.enabled) {
        const hash = createHash('sha256').update(read(entry)).digest('hex')
        plugin.entry = pathToFileURL(resolve(entry)).href + '?v=' + hash
      }
    } catch (error) { plugin.error = error.message }
    return plugin
  }

  function discover() {
    // Only explicitly bundled entries may start enabled. Never resolve their
    // code from a same-named folder in the user's plugin directory.
    const bundled = builtins.map(info => {
      try {
        const config = state(info.id)
        return { ...info, enabled: config.enabled !== false, preferences: config.preferences || {} }
      } catch (error) { return { ...info, enabled: false, error: error.message } }
    })
    const local = list('plugins')
      .filter(item => item.isDirectory && validId(item.name) && exists('plugins/' + item.name + '/plugin.yml'))
      .filter(item => !builtins.some(info => info.id === item.name))
      .map(item => describe(item.name))
      .sort((a, b) => a.name.localeCompare(b.name))
    return [...bundled, ...local]
  }

  function update(id, change) {
    const config = state(id)
    if (typeof change.enabled === 'boolean') config.enabled = change.enabled
    else if (validId(change.key) && ['boolean', 'number', 'string'].includes(typeof change.value)) {
      config.preferences = { ...config.preferences, [change.key]: change.value }
    } else throw Error('Invalid plugin preference')
    write('plugin-settings/' + id + '.json', JSON.stringify(config, null, 2))
  }

  return { discover, update }
}

module.exports = { createCatalog }

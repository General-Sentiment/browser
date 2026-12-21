// Also serialized into page scripts. Keep this function self-contained.
function createScope() {
  const cleanups = []
  let disposed = false

  function onDispose(cleanup) {
    if (typeof cleanup !== 'function') throw new TypeError('Expected a cleanup function')
    if (disposed) return cleanup()
    cleanups.push(cleanup)
  }

  function on(target, type, listener, options) {
    if (disposed) return
    target.addEventListener(type, listener, options)
    onDispose(() => target.removeEventListener(type, listener, options))
  }

  function effect(setup) {
    if (!disposed) onDispose(setup())
  }

  async function dispose() {
    if (disposed) return
    disposed = true
    while (cleanups.length) {
      try {
        const result = cleanups.pop()()
        if (result?.then) await result
      } catch (error) { console.warn('Plugin cleanup failed', error) }
    }
  }

  return { ctx: { on, effect, onDispose }, dispose }
}

// One host per lifetime (for site rules, one top-level document).
// Serialize changes so a slow activation cannot outlive a later disable.
function createPluginHost() {
  const active = new Map()
  let queue = Promise.resolve()

  async function apply(plugins) {
    const wanted = new Map(plugins.map(plugin => [plugin.id, plugin]))
    const errors = new Map()
    const order = []
    const visiting = new Set()
    const visited = new Set()
    function visit(id) {
      if (visited.has(id)) return
      if (visiting.has(id)) {
        const path = [...visiting]
        for (const member of path.slice(path.indexOf(id))) {
          errors.set(member, 'Circular dependency')
        }
        return
      }
      visiting.add(id)
      for (const dep of wanted.get(id).requires || []) {
        if (wanted.has(dep)) visit(dep)
      }
      visiting.delete(id)
      visited.add(id)
      order.push(id)
    }
    for (const id of wanted.keys()) visit(id)

    // Retain a consumer only if every provider instance it holds also survives.
    const keep = new Set()
    for (const id of order) {
      const plugin = wanted.get(id)
      const old = active.get(id)
      const deps = plugin.requires || []
      if (old && old.version === plugin.version && !errors.has(id) &&
          old.requires.length === deps.length && deps.every(dep => keep.has(dep) && old.requires.includes(dep))) {
        keep.add(id)
      }
    }
    for (const [id, entry] of [...active].reverse()) {
      if (keep.has(id)) continue
      active.delete(id)
      await entry.dispose()
    }
    for (const id of order) {
      if (active.has(id) || errors.has(id)) continue
      const plugin = wanted.get(id)
      const requires = plugin.requires || []
      const missing = requires.filter(dep => !active.has(dep))
      if (missing.length) {
        errors.set(id, 'Waiting for ' + missing.join(', '))
        continue
      }
      const { ctx, dispose } = createScope()
      const entry = { version: plugin.version, requires, dispose }
      ctx.services = Object.fromEntries(requires.map(dep => [dep, active.get(dep).service]))
      ctx.provide = service => { entry.service = service }
      try {
        const cleanup = await plugin.activate(ctx)
        if (typeof cleanup === 'function') ctx.onDispose(cleanup)
        active.set(id, entry)
      } catch (error) {
        await dispose()
        errors.set(id, error?.message || String(error))
        console.warn('Plugin activation failed', id, error)
      }
    }
    return errors
  }

  function reconcile(plugins) {
    queue = queue.then(() => apply(plugins))
    return queue
  }

  return { reconcile, dispose: () => reconcile([]) }
}

export { createPluginHost, createScope }

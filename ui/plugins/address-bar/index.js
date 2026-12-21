import { html, useState, useMemo, useRef, useEffect, useLayoutEffect, useCallback } from '../../lib/preact.js'
import { domainKey } from '../../lib/domain.js'
import { Suggestions } from '../../components/suggestions.js'
import { LockButton } from '../../components/lock-icon.js'

export default {
  activate(ctx) {
    ctx.addressBar(AddressBar)
  },
}

function AddressBar({ inputRef, query, setQuery, currentUrl, commands, showMessage, locks, toggleLock, navigate }) {
  const [history, setHistory] = useState([])
  const [selectedIdx, setSelectedIdx] = useState(-1)
  const listRef = useRef(null)

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
    window.browser.getHistory().then(setHistory)
  }, [])

  const commandMode = query.trimStart().startsWith('>')
  const selectItem = useCallback(async item => {
    if (!item.run) return navigate(item.url)
    setSelectedIdx(-1)
    setQuery(currentUrl)
    inputRef.current?.focus()
    let message
    try { message = await item.run() }
    catch (error) { message = error.message || 'Command failed' }
    if (typeof message === 'string') showMessage(message)
  }, [navigate, currentUrl, showMessage])

  const domainMatch = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q || q.startsWith('>') || q.includes('/') || q.includes(' ')) return null
    const seen = new Set()
    for (const h of history) {
      try {
        const host = new URL(h.url).hostname.replace(/^www\./, '')
        if (seen.has(host)) continue
        seen.add(host)
        if (host.startsWith(q)) {
          return { url: 'https://' + host, title: host, isDomain: true }
        }
      } catch {}
    }
    return null
  }, [query, history])

  const isTyping = useMemo(() => {
    const q = query.trim()
    if (!q) return false
    return q !== currentUrl
  }, [query, currentUrl])

  const suggestions = useMemo(() => {
    if (!isTyping) return []
    const q = query.trim()
    if (commandMode) {
      const search = q.slice(1).trim().toLowerCase()
      return commands.filter(c => (c.title + ' ' + c.plugin).toLowerCase().includes(search))
    }
    const items = q
      ? history.filter(h =>
          h.url.toLowerCase().includes(q.toLowerCase()) ||
          h.title?.toLowerCase().includes(q.toLowerCase())
        ).slice(0, 8)
      : []
    if (domainMatch) {
      const filtered = items.filter(h => {
        try { return new URL(h.url).hostname.replace(/^www\./, '') !== new URL(domainMatch.url).hostname } catch { return true }
      })
      return [domainMatch, ...filtered.slice(0, 7)]
    }
    return items
  }, [query, history, domainMatch, isTyping, commandMode, commands])

  // Set the default before the next keystroke can move the selection.
  useLayoutEffect(() => {
    if ((domainMatch || commandMode) && suggestions.length > 0) {
      setSelectedIdx(0)
    } else {
      setSelectedIdx(-1)
    }
  }, [query, domainMatch, commandMode, suggestions.length])

  useEffect(() => {
    if (!listRef.current) return
    if (selectedIdx < 0) {
      listRef.current.scrollTop = 0
    } else {
      listRef.current.children[selectedIdx]?.scrollIntoView({ block: 'nearest' })
    }
  }, [selectedIdx, suggestions.length])

  const submit = useCallback(() => {
    if (!query.trim()) return
    navigate(query.trim())
  }, [query, navigate])

  // The domain the lock icon acts on: whatever's in the bar, falling back to
  // the current page. null (icon hidden) for searches and non-host input.
  const activeDomain = useMemo(
    () => domainKey(query) || domainKey(currentUrl),
    [query, currentUrl]
  )
  const isLocked = activeDomain ? locks.includes(activeDomain) : false

  const onKeyDown = useCallback((e) => {
    if (e.isComposing) return
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      setSelectedIdx(i => Math.min(i + 1, suggestions.length - 1))
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      setSelectedIdx(i => Math.max(i - 1, -1))
    } else if (e.key === 'Tab') {
      if (selectedIdx >= 0 && selectedIdx < suggestions.length) {
        e.preventDefault()
        const item = suggestions[selectedIdx]
        setQuery(commandMode ? '> ' + item.title : item.url)
      }
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const item = suggestions[selectedIdx] || (commandMode && suggestions[0])
      if (item) selectItem(item)
      else if (!commandMode) submit()
    }
  }, [suggestions, selectedIdx, commandMode, selectItem, submit])

  return html`
    <div class="overlay-input-wrap">
      ${commandMode && !suggestions.length && html`
        <div class="command-empty" role="status">${commands.length
          ? 'No matching commands'
          : 'Enable a plugin with commands in Settings.'}</div>
      `}
      <${Suggestions}
        items=${suggestions}
        selectedIdx=${selectedIdx}
        onSelect=${selectItem}
        onHover=${(i) => setSelectedIdx(i)}
        listRef=${listRef}
      />
      <div class="url-input-row">
        <input
          ref=${inputRef}
          class="url-input"
          type="text"
          placeholder="Search or enter a URL..."
          value=${query}
          onInput=${e => { setQuery(e.target.value); setSelectedIdx(-1) }}
          onKeyDown=${onKeyDown}
          role="combobox"
          aria-expanded=${suggestions.length > 0}
          aria-controls="suggestions-list"
          aria-activedescendant=${selectedIdx >= 0 ? `suggestion-${selectedIdx}` : undefined}
          aria-autocomplete="list"
          aria-label="Search or enter URL"
        />
        ${!commandMode && activeDomain && html`<${LockButton} locked=${isLocked} onClick=${() => toggleLock(activeDomain)} />`}
      </div>
    </div>
  `
}

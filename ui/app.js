import { html, render, useState, useEffect, useRef, useCallback, useMemo } from './lib/preact.js'
import { SettingsView } from './settings.js'
import { Toast } from './components/toast.js'
import { Suggestions } from './components/suggestions.js'
import { SettingsGear } from './components/settings-gear.js'
import { LockButton, LockGlyph } from './components/lock-icon.js'

// Reduce a URL or typed address to the domain we lock against: the last two
// labels of the hostname (so a lock on "example.com" also covers
// "mail.example.com"). Returns null for searches, single-label hosts, and
// anything that isn't host-shaped — those can't be locked.
function domainKey(input) {
  if (!input) return null
  let s = String(input).trim().toLowerCase()
  if (!s || s.includes(' ')) return null
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, '')   // strip scheme
  s = s.split(/[/?#]/)[0]                          // host portion only
  s = s.split('@').pop().split(':')[0]             // drop userinfo / port
  if (!s || !/^[a-z0-9.-]+$/.test(s)) return null
  const labels = s.split('.').filter(Boolean)
  if (labels.length < 2) return null
  return labels.slice(-2).join('.')
}

function App() {
  const [visible, setVisible] = useState(false)
  const [query, setQuery] = useState('')
  const [currentUrl, _setCurrentUrl] = useState('')
  const currentUrlRef = useRef('')
  const setCurrentUrl = (v) => { currentUrlRef.current = v; _setCurrentUrl(v) }
  const [history, setHistory] = useState([])
  const [selectedIdx, setSelectedIdx] = useState(-1)
  const [blankTab, _setBlankTab] = useState(false)
  const blankTabRef = useRef(false)
  const setBlankTab = (v) => { blankTabRef.current = v; _setBlankTab(v) }
  const [view, _setView] = useState('main')
  const viewRef = useRef('main')
  const setView = (v) => { viewRef.current = v; _setView(v) }
  const [toast, setToast] = useState(null)
  const [toastAction, setToastAction] = useState(null)
  const toastTimer = useRef(null)
  const inputRef = useRef(null)
  const listRef = useRef(null)

  // Locked domains live in locks.json (via window.browser.data) so the
  // address-bar toggle and the settings password editor never clobber each
  // other. The unlock password lives in settings.yml as lock_password.
  const [locks, _setLocks] = useState([])
  const locksRef = useRef([])
  const setLocks = (v) => { locksRef.current = v; _setLocks(v) }
  // gate: { domain, url } while a password prompt is showing. url is the
  // pending navigation target (null when triggered by the lock icon).
  const [gate, _setGate] = useState(null)
  const gateRef = useRef(null)
  // Mirror the gate to main so its Escape shortcut defers to us (cancel the
  // gate, restore the address bar) instead of hiding the overlay on URL pages.
  const setGate = (v) => { gateRef.current = v; _setGate(v); window.browser.setLockGate(!!v) }
  const [gatePassword, setGatePassword] = useState('')
  const [gateError, setGateError] = useState(false)
  const gateInputRef = useRef(null)

  function openOverlay() {
    setView('main')
    setSelectedIdx(-1)
    setGate(null)
    setGatePassword('')
    setGateError(false)
    setQuery(currentUrlRef.current)
  }

  const persistLocks = useCallback((next) => {
    setLocks(next)
    window.browser.data.writeJSON('locks.json', next)
  }, [])

  const openGate = useCallback((domain, url) => {
    setGatePassword('')
    setGateError(false)
    setGate({ domain, url })
    setTimeout(() => gateInputRef.current && gateInputRef.current.focus(), 30)
  }, [])

  const cancelGate = useCallback(() => {
    setGate(null)
    setGatePassword('')
    setGateError(false)
    setTimeout(() => { if (inputRef.current) { inputRef.current.focus(); inputRef.current.select() } }, 30)
  }, [])

  useEffect(() => {
    window.browser.onToggleOverlay(() => {
      // During a password gate, keep the overlay up and just refocus the
      // prompt rather than toggling the address bar underneath it.
      if (gateRef.current) {
        setTimeout(() => gateInputRef.current && gateInputRef.current.focus(), 10)
        return
      }
      setVisible(v => {
        if (v) {
          // If in settings, go back to main and focus input
          if (viewRef.current === 'settings') {
            setView('main')
            return v
          }
          // If input isn't focused, focus it instead of closing
          if (inputRef.current && document.activeElement !== inputRef.current) {
            inputRef.current.focus()
            inputRef.current.select()
            return v
          }
          // Don't allow closing if on a blank tab
          if (blankTabRef.current) return v
          window.browser.setOverlayVisible(false)
          return false
        }
        window.browser.setOverlayVisible(true)
        return v
      })
    })
    window.browser.onShowOverlay(() => {
      setBlankTab(!currentUrlRef.current)
      setVisible(true)
      openOverlay()
    })
    window.browser.onHideOverlay(() => {
      setBlankTab(false)
      setVisible(false)
    })
    window.browser.onStateUpdate(state => {
      setCurrentUrl(state.url || '')
      setBlankTab(!state.url)
    })
    window.browser.onShowSettings(() => {
      setVisible(true)
      if (gateRef.current) cancelGate()
      setView('settings')
    })
    window.browser.onToast((msg) => {
      setToast(null)
      setToastAction(null)
      setTimeout(() => {
        setToast(msg)
        clearTimeout(toastTimer.current)
        toastTimer.current = setTimeout(() => setToast(null), 2000)
      }, 10)
    })
    window.browser.onSourceChanged(() => {
      setToast('Reload')
      setToastAction(() => () => {
        window.browser.reloadUI(viewRef.current)
      })
      clearTimeout(toastTimer.current)
    })
    window.browser.getOverlayState().then(s => {
      if (!s) return
      setCurrentUrl(s.url || '')
      setBlankTab(s.blankTab)
      if (s.visible || s.blankTab) {
        setVisible(true)
        if (s.view === 'settings') setView('settings')
        else openOverlay()
      }
    })

    window.browser.data.readJSON('locks.json').then(r => {
      if (r.ok && Array.isArray(r.data)) setLocks(r.data)
    })
  }, [])

  useEffect(() => {
    // Capture phase + refs so this fires regardless of which element has
    // focus and without depending on possibly-stale React state. Anything
    // with a loaded URL page falls back to the page on Escape; blank tabs
    // have nothing to fall back to so we leave the overlay alone.
    const handler = (e) => {
      if (e.isComposing || e.key !== 'Escape') return
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      if (gateRef.current) {
        e.preventDefault()
        e.stopPropagation()
        cancelGate()
        return
      }
      if (blankTabRef.current) return
      if (!currentUrlRef.current) return
      e.preventDefault()
      e.stopPropagation()
      setVisible(false)
      window.browser.setOverlayVisible(false)
    }
    document.addEventListener('keydown', handler, true)
    return () => document.removeEventListener('keydown', handler, true)
  }, [])

  useEffect(() => {
    if (!visible || view !== 'main') return
    const input = inputRef.current
    input?.focus()
    input?.select()
    window.browser.getHistory().then(setHistory)
  }, [visible, view])

  const hideOverlay = useCallback(() => {
    if (blankTab) return
    setVisible(false)
    window.browser.setOverlayVisible(false)
  }, [blankTab])

  const dismissAndNavigate = useCallback((url) => {
    // Locked domain: don't load the page. Show the password gate instead;
    // a correct password unlocks the domain and then navigates.
    const d = domainKey(url)
    if (d && locksRef.current.includes(d)) {
      openGate(d, url)
      return
    }
    setBlankTab(false)
    window.browser.navigate(url)
    setVisible(false)
    window.browser.setOverlayVisible(false)
  }, [openGate])

  const domainMatch = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q || q.includes('/') || q.includes(' ')) return null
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

  const filteredHistory = useMemo(() => {
    if (!isTyping) return []
    const q = query.trim()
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
  }, [query, history, domainMatch, isTyping])

  useEffect(() => {
    if (domainMatch && filteredHistory.length > 0) {
      setSelectedIdx(0)
    } else {
      setSelectedIdx(-1)
    }
  }, [query, domainMatch, filteredHistory.length])

  useEffect(() => {
    if (!listRef.current) return
    if (selectedIdx < 0) {
      listRef.current.scrollTop = 0
    } else {
      listRef.current.children[selectedIdx]?.scrollIntoView({ block: 'nearest' })
    }
  }, [selectedIdx, filteredHistory.length])

  const submit = useCallback(() => {
    if (!query.trim()) return
    dismissAndNavigate(query.trim())
  }, [query, dismissAndNavigate])

  // The domain the lock icon acts on: whatever's in the bar, falling back to
  // the current page. null (icon hidden) for searches and non-host input.
  const activeDomain = useMemo(
    () => domainKey(query) || domainKey(currentUrl),
    [query, currentUrl]
  )
  const isLocked = activeDomain ? locks.includes(activeDomain) : false

  const toggleLock = useCallback(() => {
    if (!activeDomain) return
    if (locksRef.current.includes(activeDomain)) {
      // Locked → unlocking requires the password.
      openGate(activeDomain, null)
    } else {
      persistLocks([...locksRef.current, activeDomain])
    }
  }, [activeDomain, openGate, persistLocks])

  const submitGate = useCallback(async () => {
    const g = gateRef.current
    if (!g) return
    const s = await window.browser.getSettings()
    if (gateRef.current !== g) return
    const expected = (s && s.lock_password) || ''
    if (gatePassword === expected) {
      persistLocks(locksRef.current.filter(x => x !== g.domain))
      setGate(null)
      setGatePassword('')
      setGateError(false)
      if (g.url) {
        setBlankTab(false)
        window.browser.navigate(g.url)
        setVisible(false)
        window.browser.setOverlayVisible(false)
      } else {
        setTimeout(() => { if (inputRef.current) { inputRef.current.focus(); inputRef.current.select() } }, 30)
      }
    } else {
      setGateError(true)
      setGatePassword('')
      setTimeout(() => gateInputRef.current && gateInputRef.current.focus(), 30)
    }
  }, [gatePassword, persistLocks])

  const onKeyDown = useCallback((e) => {
    if (e.isComposing) return
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      setSelectedIdx(i => Math.min(i + 1, filteredHistory.length - 1))
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      setSelectedIdx(i => Math.max(i - 1, -1))
    } else if (e.key === 'Tab') {
      if (selectedIdx >= 0 && selectedIdx < filteredHistory.length) {
        e.preventDefault()
        setQuery(filteredHistory[selectedIdx].url)
      }
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const url = selectedIdx >= 0 && selectedIdx < filteredHistory.length
        ? filteredHistory[selectedIdx].url
        : query.trim()
      if (!url) return
      if (selectedIdx >= 0) {
        dismissAndNavigate(url)
      } else {
        submit()
      }
    }
  }, [filteredHistory, selectedIdx, query, submit, dismissAndNavigate])

  return html`
    <${Toast} message=${toast} onClick=${toastAction} />
    ${!visible ? null : html`
    <div class="overlay-backdrop" onClick=${hideOverlay}>
      <div class="overlay" onClick=${e => e.stopPropagation()}>

        ${view === 'settings'
          ? html`<${SettingsView} onBack=${() => setView('main')} />`
          : html`
            <div class="overlay-body">
              <${SettingsGear} onClick=${() => setView('settings')} />

              <div class="overlay-bottom">
                ${gate
                  ? html`
                    <div class="lock-gate ${gateError ? 'error' : ''}">
                      <div class="lock-gate-label">
                        <${LockGlyph} locked=${true} size=${16} />
                        <span><strong>${gate.domain}</strong> is locked</span>
                      </div>
                      <div class="overlay-input-wrap">
                        <input
                          ref=${gateInputRef}
                          class="url-input"
                          type="password"
                          placeholder="Enter password to unlock"
                          value=${gatePassword}
                          onInput=${e => { setGatePassword(e.target.value); setGateError(false) }}
                          onKeyDown=${e => {
                            if (e.isComposing) return
                            if (e.key === 'Enter') { e.preventDefault(); submitGate() }
                            else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancelGate() }
                          }}
                          aria-label="Password to unlock site"
                        />
                      </div>
                      ${gateError && html`<div class="lock-gate-error">Incorrect password</div>`}
                    </div>
                  `
                  : html`
                    <div class="overlay-input-wrap">
                      <${Suggestions}
                        items=${filteredHistory}
                        selectedIdx=${selectedIdx}
                        onSelect=${(h) => dismissAndNavigate(h.url)}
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
                          aria-expanded=${filteredHistory.length > 0}
                          aria-controls="suggestions-list"
                          aria-activedescendant=${selectedIdx >= 0 ? `suggestion-${selectedIdx}` : undefined}
                          aria-autocomplete="list"
                          aria-label="Search or enter URL"
                        />
                        ${activeDomain && html`<${LockButton} locked=${isLocked} onClick=${toggleLock} />`}
                      </div>
                    </div>
                  `
                }
              </div>
            </div>
          `
        }
      </div>
    </div>
    `}
  `
}

render(html`<${App} />`, document.getElementById('app'))

import { html, render, useState, useEffect, useLayoutEffect, useRef, useCallback, Component } from './lib/preact.js'
import { usePlugins } from './plugins.js'
import { SettingsView } from './settings.js'
import { Toast } from './components/toast.js'
import { domainKey } from './lib/domain.js'
import { SettingsGear } from './components/settings-gear.js'
import { LockGlyph } from './components/lock-icon.js'

// Blank windows still need a way to navigate if the address plugin is off or fails.
function BasicInput({ inputRef, query, setQuery, navigate }) {
  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])
  return html`
    <div class="overlay-input-wrap">
      <input class="url-input" ref=${inputRef} value=${query} aria-label="Search or enter URL"
        placeholder="Search or enter a URL..." onInput=${e => setQuery(e.target.value)}
        onKeyDown=${e => {
          if (e.key === 'Enter' && !e.isComposing && query.trim()) navigate(query.trim())
        }} />
    </div>
  `
}

class AddressSlot extends Component {
  static getDerivedStateFromError() { return { failed: true } }
  render({ component, ...props }, { failed }) {
    const Bar = failed || !component ? BasicInput : component
    return html`<${Bar} ...${props} />`
  }
}

function App() {
  const [visible, setVisible] = useState(false)
  const [query, setQuery] = useState('')
  const [currentUrl, _setCurrentUrl] = useState('')
  const currentUrlRef = useRef('')
  const titleRef = useRef('')
  const setCurrentUrl = (v) => { currentUrlRef.current = v; _setCurrentUrl(v) }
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
  const previousGate = useRef(null)
  const barRef = useRef(null)

  // The address bar remounts after the prompt, so its shackle has no
  // previous transform to transition from. Only open it on a real unlock.
  useLayoutEffect(() => {
    const previous = previousGate.current
    previousGate.current = gate
    const bar = barRef.current
    if (!bar || (!previous && !gate) || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const incoming = gate ? '.lock-gate-label, .url-input' : '.url-input-row, .suggestions'
    for (const element of bar.querySelectorAll(incoming)) {
      element.animate([
        { opacity: 0, transform: gate ? 'translateY(4px)' : 'translateY(-4px)' },
        { opacity: 1, transform: 'none' },
      ], { duration: 180, easing: 'ease-out' })
    }
    if (previous && !gate && !locksRef.current.includes(previous.domain)) {
      bar.querySelector('.lock-glyph.unlocked .lock-shackle')?.animate(
        [{ transform: 'rotate(0deg)' }, {}],
        { duration: 260, easing: 'cubic-bezier(.2, .8, .3, 1)' })
    }
  }, [gate])

  function openOverlay() {
    setView('main')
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
      titleRef.current = state.title || ''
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
      titleRef.current = s.title || ''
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

  const plugins = usePlugins({
    current: () => ({ url: currentUrlRef.current, title: titleRef.current }),
  }, dismissAndNavigate)
  const toggleLock = useCallback((activeDomain) => {
    if (!activeDomain) return
    if (locksRef.current.includes(activeDomain)) {
      // Locked → unlocking requires the password.
      openGate(activeDomain, null)
    } else {
      persistLocks([...locksRef.current, activeDomain])
    }
  }, [openGate, persistLocks])

  const showMessage = useCallback(message => {
    clearTimeout(toastTimer.current)
    setToastAction(null)
    setToast(message)
    toastTimer.current = setTimeout(() => setToast(null), 2500)
  }, [])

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

  return html`
    <${Toast} message=${toast} onClick=${toastAction} />
    ${!visible ? null : html`
    <div class="overlay-backdrop" onClick=${hideOverlay}>
      <div class="overlay" onClick=${e => e.stopPropagation()}>

        ${view === 'settings'
          ? html`<${SettingsView} plugins=${plugins} onBack=${() => setView('main')} />`
          : html`
            <div class="overlay-body">
              <${SettingsGear} onClick=${() => setView('settings')} />

              <div class="overlay-bottom" ref=${barRef}>
                ${gate
                  ? html`
                    <div class="lock-gate ${gateError ? 'error' : ''}">
                      <div class="lock-gate-label">
                        <${LockGlyph} locked=${true} size=${16} />
                        <span><strong>${gate.domain}</strong> is locked</span>
                        ${gateError && html`<span class="lock-gate-error" role="alert">Incorrect password</span>`}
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
                    </div>
                  `
                  : html`
                    <${AddressSlot} key=${plugins.addressBar}
                      component=${plugins.addressBar} inputRef=${inputRef}
                      query=${query} setQuery=${setQuery} currentUrl=${currentUrl}
                      commands=${plugins.commands} showMessage=${showMessage}
                      locks=${locks} toggleLock=${toggleLock} navigate=${dismissAndNavigate} />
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

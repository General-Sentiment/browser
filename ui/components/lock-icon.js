import { html } from '../lib/preact.js'

// A padlock whose shackle springs open/closed. The shackle pivots about its
// right leg (transform-origin in style.css), so on unlock the left leg lifts
// up and out of the body. The spring comes from the cubic-bezier on the
// transform transition.
export function LockGlyph({ locked, size = 20 }) {
  return html`
    <svg
      class="lock-glyph ${locked ? 'locked' : 'unlocked'}"
      width=${size}
      height=${size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path class="lock-shackle" d="M8 11 V7.5 a4 4 0 0 1 8 0 V11" />
      <rect class="lock-body" x="5" y="11" width="14" height="9" rx="2.2" fill="currentColor" stroke="none" />
    </svg>
  `
}

export function LockButton({ locked, onClick }) {
  return html`
    <button
      type="button"
      class="lock-btn ${locked ? 'locked' : 'unlocked'}"
      onClick=${onClick}
      aria-label=${locked ? 'Unlock this site' : 'Lock this site'}
      aria-pressed=${locked}
      title=${locked ? 'Locked — click to unlock' : 'Lock this site'}
    >
      <${LockGlyph} locked=${locked} />
    </button>
  `
}

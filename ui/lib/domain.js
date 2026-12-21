// Reduce a URL or typed address to the domain we lock against: the last two
// labels of the hostname (so a lock on "example.com" also covers
// "mail.example.com"). Returns null for searches, single-label hosts, and
// anything that isn't host-shaped — those can't be locked.
export function domainKey(input) {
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

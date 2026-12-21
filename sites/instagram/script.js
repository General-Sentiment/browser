// Follow SPA navigations without replacing the page's history methods.
function checkRedirect() {
  if (location.pathname === '/' && !location.search.includes('variant=following')) {
    location.replace('/?variant=following')
  }
}

if (typeof ctx === 'undefined') window.navigation.addEventListener('currententrychange', checkRedirect)
else ctx.on(window.navigation, 'currententrychange', checkRedirect)
checkRedirect()

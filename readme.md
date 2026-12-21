# General Browser

A browser for macOS that gives the whole window to the page. Press **⌘K** to bring up the address bar, history, and plugin commands. Press **⌘,** for Settings.

[Run from source](#run-from-source) · [Keyboard shortcuts](#get-around) · [Try a plugin](#try-a-plugin) · [Plugin authoring guide](#plugin-authoring-guide) · [Site rules](#site-rules) · [Customize the UI](#customize-the-ui)

The address bar itself is a plugin. You can replace it, add commands to it, or write site rules that change how individual websites look and behave.

## Run from source

Use Node.js 22.12 or newer and npm on macOS.

```sh
git clone https://github.com/General-Sentiment/browser.git
cd browser
npm ci
npm start
```

Development mode reads [ui/](ui/) directly from the repo. It shares your browser data, site rules, and plugins with the installed app. Changes to [main.js](main.js) or [preload.js](preload.js) need a restart.

| Command | Purpose |
| --- | --- |
| `npm test` | Run the catalog, lifecycle, and site rule tests |
| `npm run test:electron` | Exercise the browser and plugins in isolated Electron profiles |
| `npm run build` | Build the universal macOS app, DMG, and ZIP in `dist/` |

The app uses Electron, Preact, and htm. The overlay runs plain ES modules without a build step. Start with [ui/app.js](ui/app.js) for the overlay shell, [ui/plugins/address-bar/index.js](ui/plugins/address-bar/index.js) for the address bar, [ui/settings.js](ui/settings.js) for Settings, and [ui/plugins.js](ui/plugins.js) for plugin loading and controls.

## Get around

Type a URL or search query and press **Return**. Use **↑** and **↓** to move through suggestions. Press **Tab** to fill in a suggestion or **Return** to open it.

| Shortcut | Action |
| --- | --- |
| ⌘K, ⌘L, or ⌘; | Open or focus the address bar |
| ⌘, | Open Settings |
| ⌘T or ⌘N | Open a new window |
| ⌘W | Close the window |
| ⌘[ or ⌘] | Go back or forward |
| ⌘R | Reload the page, or the overlay if it's open |
| ⇧⌘R | Reload the page without using the cache |
| Escape | Dismiss a site lock prompt or return to the page |

On a blank window, the address bar stays open so you always have somewhere to type.

## Settings

Press **⌘,** or click the gear in the address bar. Click the **×** in the same spot to go back.

- **General** lets you choose light, dark, or system appearance. Click **Set as default** to ask macOS to open web links in General Browser. Opening the app won’t prompt you to switch.
- **Privacy** lets you clear browsing history and set a site lock password.
- **Window size** lets you save named presets and resize the current window in one click.

To lock a site, press **⌘K** on the page and click the padlock. Click it again to unlock the site, or enter the password when you next open that domain from the address bar. Press **Escape** to cancel the prompt.

**Site lock is for casual privacy.** The browser stores the password in plain text in `settings.yml`. Use a password you don't use anywhere else.

## Try a plugin

The [Address bar](ui/plugins/address-bar/index.js) is a built-in plugin. It starts enabled. Type `>` at the start of the address bar to see commands from other plugins.

1. Open **Settings → Plugins** and enable [Reading list](examples/plugins/reading-list) and [Open saved page](examples/plugins/open-saved).
2. Visit a page, press **⌘K**, type `>save`, and press **Return**.
3. Visit another page and try `>open`. You’ll return to the page you saved.

Save a few pages and change **Page to open** in Settings to switch between the newest and oldest. Disable **Reading list** to see how **Open saved page** waits for it. Enable it again and the command comes back.

The browser copies these examples when it first creates `~/.general-browser/plugins/`. If you already have that folder, you can copy the [example folders](examples/plugins) into it yourself.

**Only enable plugins you trust.** Overlay plugins run with the same access as the browser UI. They can read browsing data and read or write files on your computer.

### Address bar

The default plugin handles URL entry, history suggestions, keyboard selection, commands, and the site lock button. You can turn it off in **Settings → Plugins**. A basic field still lets you enter URLs and searches. The browser keeps checking locked sites either way.

## Plugin authoring guide

### Build your first command

Let’s add a command that shows the current page title. A switch in Settings will let you show the URL instead.

Open **Settings → Plugins → Open folder**. Create a folder called `page-info` with two files.

```text
page-info/
  plugin.yml
  index.js
```

The folder name is the plugin ID. Start it with a lowercase letter or digit. After that, you can also use hyphens and underscores. Choose an ID you can keep, since other plugins and saved preferences use it.

**`plugin.yml`** tells the browser what to show in Settings.

```yaml
name: Page info
description: Show the current page title or URL.
```

**`index.js`** is a plain JavaScript module. The browser calls `activate(ctx)` once per window when the plugin starts.

```js
export default {
  activate(ctx) {
    const showUrl = ctx.settings({
      key: 'show-url',
      title: 'Show URL instead of title',
      default: false,
    })

    ctx.command('Show page info', () => {
      const { title, url } = ctx.page.current()
      if (!url) return 'Open a page first'
      return showUrl ? url : title || url
    })
  },
}
```

Save both files and enable **Page info** in Settings. Visit a page, press **⌘K**, type `>page info`, and press **Return**. You should see the page title briefly. Turn on **Show URL instead of title** and run the command again.

### Add commands and settings

Register commands and settings inside `activate`. The browser removes them when the plugin stops.

| API | What it does |
| --- | --- |
| `ctx.command(title, handler)` | Adds a command. Return a string to show a brief message. Async handlers work too. |
| `ctx.page.current()` | Returns `{ title, url }` for this window. Call it inside the handler to get the latest page. |
| `ctx.navigate(url)` | Opens a URL through the browser’s site lock check. |
| `ctx.settings({ key, title, default, hint, options })` | Adds a control and returns its current value. A boolean gives you a switch. A string gives you a text field. Add an array of strings in `options` for a dropdown. |
| `ctx.settings({ title, component })` | Renders a custom Preact control. Use `ctx.html` for templates. The component receives `{ preferences, set }`. Call `set(key, value)` to save a string, number, or boolean. |
| `ctx.data` | Reads and writes files under `~/.general-browser/plugin-data/<id>/`. |

Give each setting a unique key using the same naming rules as plugin IDs. For dropdowns, include the default value in `options`. The browser shares preferences and saved files across windows. Changing a preference restarts the plugin with its new value.

### Provide an address bar

Call `ctx.addressBar(Component)` during activation to register a Preact component. The built-in Address bar takes priority while enabled. To try a replacement, enable your plugin and switch off **Address bar** in Settings. If several replacements are active, the first in Settings wins.

The component receives `query`, `setQuery`, `currentUrl`, and `inputRef`. Attach the ref to your input so the browser can focus it with **⌘K**. Use `navigate(url)` to submit a URL or search. The other props are `commands`, `showMessage`, `locks`, and `toggleLock`. See the [default implementation](ui/plugins/address-bar/index.js) for an example.

The ID `address-bar` is reserved for the built-in plugin. Use a different folder name for a replacement.

### Save data

Use `ctx.data` for your plugin’s own files. For example, add this inside `activate(ctx)` to save a page for later.

```js
ctx.command('Save current page', async () => {
  const page = ctx.page.current()
  if (!page.url) return 'Open a page first'
  const result = await ctx.data.writeJSON('saved.json', page)
  return result.ok ? 'Page saved' : result.error
})
```

Read it back with `await ctx.data.readJSON('saved.json')`. Removing a plugin leaves its files and preferences in place.

| Storage API | Where it works |
| --- | --- |
| `ctx.data` | Your plugin’s folder, using relative paths |
| `window.browser.data` | The browser’s data directory, using relative paths |
| `window.browser.fs` | Files elsewhere on disk, using absolute paths or `~/…` |

All three return `{ ok: true, data? }` or `{ ok: false, error }`. Writes create parent directories. Deleting a file moves it to the Trash.

Use `read` and `write` for text. The same methods are available with `JSON`, `Bytes`, `Blob`, and `Markdown` suffixes. You can also call `exists`, `list`, and `delete`. See [preload.js](preload.js) for the full API.

Markdown files can include YAML frontmatter. For example, `await window.browser.fs.readMarkdown('~/Notes/today.md')` returns `{ frontmatter, body }` in `data` on success. Writing frontmatter reserializes the YAML and drops comments.

### Use another plugin’s service

[Reading list](examples/plugins/reading-list/index.js) shares a function by calling `ctx.provide({ pages })` during activation. [Open saved page](examples/plugins/open-saved/index.js) uses that function to read the list.

To use the same service, add this line to your `plugin.yml`.

```yaml
requires: [reading-list]
```

Then register a command inside `activate(ctx)`.

```js
ctx.command('Count saved pages', async () => {
  const pages = await ctx.services['reading-list'].pages()
  return `Saved pages: ${pages.length}`
})
```

The browser starts dependencies first and stops them last. If a dependency is missing, disabled, or fails to start, Settings tells you which plugin is waiting. Enable the dependency yourself. The browser restarts waiting plugins as soon as it can. If two plugins require each other, remove one of those requirements to break the cycle.

### Handle edits and cleanup

The browser watches the plugins folder. Editing `index.js` reloads that plugin and its dependents. If you edit a module imported by `index.js`, open the overlay and press **⌘R** to clear the module cache.

Keep setup inside `activate`. The browser can reuse a cached module when you re-enable a plugin. Use these helpers to avoid leaving duplicate listeners and timers behind.

- `ctx.on(target, event, listener, options?)` adds a DOM listener and removes it when the plugin stops.
- `ctx.effect(setup)` runs setup immediately. Return a cleanup function from setup.
- `ctx.onDispose(cleanup)` registers a cleanup function directly. You can also return one from `activate`.

The [plugin host](ui/lib/plugin-host.mjs) runs cleanups in reverse order, including when activation fails. It can only clean up effects you register. A completed redirect or network request can’t be undone.

### If your plugin doesn’t appear

- **Missing from Settings?** Check the folder name and make sure `plugin.yml` sits directly inside it. The manifest needs a `name`.
- **Listed but inactive?** Read the message under its name. Check for a missing `index.js`, a missing dependency, or an error in `activate`.
- **Command missing?** Check that the plugin is enabled, then type `>` by itself to see every available command.

## Site rules

Use a site rule to change a website. Use an overlay plugin to change the browser UI. Site scripts run in the page and have no access to the overlay’s filesystem APIs.

The browser includes rules for [YouTube](sites/youtube), [Instagram](sites/instagram), and [X](sites/twitter). They follow the [Fence](https://generalsentiment.co/fence/) approach. For example, the YouTube rule redirects the homepage to subscriptions and opens Shorts in the regular player.

Open **Settings → Site rules** to toggle rules or edit `~/.general-browser/sites/sites.yaml`. Each rule needs a unique name or a stable `id`. Paths start at `~/.general-browser/`, and `*` matches any characters in the URL.

```yaml
rules:
  - name: YouTube
    enabled: true
    matches:
      - "*://www.youtube.com/*"
    css:
      - sites/youtube/style.css
    js:
      - sites/youtube/script.js
```

Start with CSS if you just want to hide or restyle something. For sites that change the URL without reloading, use the same cleanup helpers as overlay plugins. This script keeps a class in sync with the current route.

```js
function update() {
  document.body.classList.toggle('reader-active', location.pathname.startsWith('/read/'))
}

ctx.on(window.navigation, 'currententrychange', update)
ctx.onDispose(() => document.body.classList.remove('reader-active'))
update()
```

The [site rule adapter](plugins/site-rules.js) checks rules on page load, navigation, toggles, and file edits. When a rule stops matching, the browser removes its styles and runs its cleanups. Unchanged rules stay active.

## Customize the UI

The installed app copies its overlay into `~/.general-browser/ui/` on first launch. Edit the HTML, CSS, or JavaScript directly. Open the overlay and press **⌘R** to see your changes.

### Install updates

When an update is available, open **Settings → Updates**.

- **Browser update** — Click **Update** to download the new version, then **Restart to update**. If the update fails, the reason appears beside **Retry**.
- **UI update** — Click **Open folder** to prepare the changes in `~/.general-browser/`. The browser writes `UPDATE.md` and `pending-update.yml` so you can review the changes before merging them with your own edits.

To merge a UI update with a coding agent, open that folder and ask it to “Apply `UPDATE.md` and preserve my local changes.” If your agent supports `/update-ui`, you can run that instead. Press **⌘R** with the address bar open to load the updated UI.

### Where your files live

| Path under `~/.general-browser/` | Contents |
| --- | --- |
| `settings.yml` | Start page, search engine, appearance, window presets, and site lock password |
| `history.json`, `window-state.json` | Recent pages and window position |
| `locks.json` | Locked domains |
| `plugins/` | One folder per overlay plugin |
| `plugin-settings/`, `plugin-data/` | Enabled flags, preferences, and files saved by plugins |
| `sites/` | Site rules and their CSS and JavaScript |
| `ui/`, `ui-manifest.json` | Your editable overlay and the baseline used to detect updates |

---

Built with [General App](https://generalsentiment.co/app/). Inspired by [Oryoki](https://github.com/thmsbfft/oryoki).

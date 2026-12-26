# Local HTML Browser

Open local HTML files and websites in tabs beside your Obsidian notes.

![A weekly plan note next to an HTML dashboard running in the browser pane](docs/overview.png)

Local pages work the way they do in Chrome: relative paths, JavaScript modules and saved data included. Websites and `localhost` dev servers open in the same tabs.

- **Live reload.** Save the HTML, CSS or JS and the page updates.
- **Real tabs.** Each keeps its own page and history, and they come back after a restart.
- **Pages as notes.** Save any page as a note that opens the live page again.
- **Browser basics.** Bookmarks, history, search, find in page, zoom and the usual shortcuts.
- **Private by default.** No telemetry, and sites must ask before using your camera, microphone, location or clipboard.

![Ticking a task on the page, then editing its CSS and watching the page update](docs/live-reload.gif)

I built it because I run a local HTML app for daily tasks off `file://` and wanted it inside Obsidian instead of in a separate browser. It has since grown into a general browser pane.

**Desktop only.** Requires **Obsidian 1.12.7 or newer**.

## Install

In Obsidian, go to **Settings → Community plugins → Browse** and search for **Local HTML Browser**. The globe icon in the ribbon opens it.

By hand: download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/pranavshantagiri/obsidian-browser-plugin/releases/latest) into:

```
<your vault>/.obsidian/plugins/local-html-browser/
```

Then enable it under Settings → Community plugins.

With [BRAT](https://github.com/TfTHacker/obsidian42-brat), add `pranavshantagiri/obsidian-browser-plugin`.

## Using it

The address bar takes any of these:

| Type | Example |
|---|---|
| A file or folder path | `C:\Projects\my-app\index.html` |
| A path inside the vault | `site/index.html` |
| An address | `example.com`, `localhost:3000`, `file:///C:/app/index.html#/today` |
| Words | Goes to your search engine (DuckDuckGo unless you change it) |

<img src="docs/start-page.png" alt="The start page, with bookmarks and recent pages" width="49%"> <img src="docs/web.png" alt="A Wikipedia article with find in page open" width="49%">

It suggests bookmarks and visited pages as you type. Folders open as a file list, and Markdown files as a rendered preview.

Each tab keeps its own page and history, so switching tabs does not reload anything. Links that ask for a new window open in a new tab.

### Shortcuts

These work while the browser pane has focus, including when you are typing in a page. On macOS, use Cmd instead of Ctrl, except for Ctrl+Tab.

| Keys | Action |
|---|---|
| Ctrl+T / Ctrl+W / Ctrl+Shift+T | New tab / close tab / reopen closed tab |
| Ctrl+Tab / Ctrl+Shift+Tab | Next / previous tab |
| Ctrl+L | Address bar |
| Ctrl+F | Find in page |
| Ctrl+R or F5 / Ctrl+Shift+R | Reload / hard reload |
| Alt+Left / Alt+Right (not macOS) | Back / forward |
| Ctrl + `+` / `-` / `0` | Zoom in / out / reset |
| Ctrl+click or middle-click a link | Open in a new tab |

Right-click a tab to pin, duplicate or rename it.

### Pages as notes

- **Open as page** gives a page its own Obsidian tab, without browser controls.
- **Save as note** writes a `.webpage` note to `Browser Pages/` that opens the live page again:

  ```yaml
  ---
  url: file:///C:/Projects/my-app/index.html
  title: Daily Tasks
  ---
  ```

- A normal Markdown note opens as a live page if its properties include `browser-page: true` and a `url`.
- `.html` files in the vault open as live pages when you click them.
- **Copy Markdown link** and **Save screenshot to vault** help bring pages into your notes.

These are in the browser's **⋮** menu and in the command palette (search for "Browser:").

## Privacy and security

- Websites run with normal browser security. They cannot open or read your local files.
- Pages have to ask before using your camera, microphone, location or clipboard. The answer lasts until Obsidian closes. Notifications are always off.
- **Allow local file access** relaxes security for local pages only, so that modules and data files load. A local page can then read other files on your computer, so only open local HTML you trust.
- **Block external internet** stops all web traffic from the browser, including requests made by local pages. `localhost` still works.
- **Incognito mode** keeps cookies and storage in memory and does not record history or tabs.
- **Clear browsing data** removes cookies, cache and page storage. This includes data saved by your local HTML apps.

### What the plugin accesses

- **Network:** only the pages you open, and what those pages load. Words typed in the address bar go to your search engine, which is DuckDuckGo unless you change it. The plugin has no telemetry, accounts or servers of its own.
- **Files outside your vault:** the plugin reads the files and folders you open, and watches the folder of an open local page so it can reload. Downloads and files you save go where you choose. This is needed because local HTML projects often live outside the vault.

## Troubleshooting

- **The page can't find its files:** turn on **Allow local file access**.
- **Auto-refresh does nothing:** both **Auto refresh** and **Watch file changes** must be on. Only local pages refresh.
- **The status bar says "Iframe Fallback":** webviews are not available in your Obsidian. Many sites and apps will not load. Settings → Compatibility has a report.

To try it out, open `sample-vault/dashboard/index.html` from this repository. It is the page in the screenshots.

## Development

```bash
npm install
npm run dev     # rebuild on change
npm run check   # lint, tests, type check and build
```

To release: update `RELEASE_NOTES.md`, run `npm version <x.y.z> --no-git-tag-version`, commit, then push a tag equal to the version. GitHub Actions builds and publishes the release.

## License

MIT

# Release notes

Requires Obsidian 1.12.7 or newer, desktop only.

## 1.3.1

- New README with screenshots, and a sample dashboard in `sample-vault/dashboard` to try.
- Clearer plugin description, and a statement of what the plugin accesses.
- Small cleanups for the current Obsidian plugin review rules. No change in how the browser works.

## 1.3.0

The plugin is now a general-purpose browser, and many things that did not work are fixed. Settings, history, bookmarks and logins carry over.

**Important fixes**

- Changing a setting no longer erases your history, bookmarks and saved tabs. The setting now also stays saved.
- Obsidian no longer crashes after opening a page while the separate Settings window is in use.
- Links between local pages work, including links that open a new tab.
- Saved `.webpage` notes open again, including older notes with a colon in the title.
- Auto-refresh works for CSS files, Markdown, `#/route` addresses and files outside the vault.
- Folders and paths containing `#` open properly.

**New**

- Every tab keeps its own live page and history. Switching tabs no longer reloads.
- Start page with bookmarks and recent pages, a bookmarks panel, and suggestions in the address bar.
- Type words to search the web. The search engine can be changed in settings.
- Find in page, zoom, print, hard reload, pinned tabs, and save a screenshot to the vault.
- Copy a page as a Markdown link, or open it in your default browser.
- Ctrl+T, Ctrl+W, Ctrl+Shift+T, Ctrl+Tab, Ctrl+L and Ctrl+F work, even while a page has focus.
- `.html` files in the vault open as live pages, or in the browser from the right-click menu.
- Clear error pages, and a reload button if a page crashes.

**Privacy and security**

- Websites must now ask before using your camera, microphone, location or clipboard. Earlier versions allowed all of these silently.
- Relaxed file access now applies to local pages only. Websites always run with normal browser security.
- **Block external internet** blocks all web traffic, including links and background requests. `localhost` still works.
- **Incognito mode** no longer writes anything to disk.
- New **Clear browsing data** button.

## 1.2.0

This release fixes the blank viewport and stuck loading spinner that showed up after 1.1.0, plus a few things that were annoying in daily use.

**Loading**

- The webview no longer sits on a pending URL forever when the pane has no size yet.
- Failed loads and blocked external URLs clear the loading state instead of spinning forever.
- Layout sync runs again after the load starts so the page actually paints once the pane is ready.

**Address bar**

- Hostnames like `google.com.in` open over HTTPS instead of being treated as a local file path.
- Windows paths and `file://` URLs still work as before.

**Images**

- PNG, JPEG, GIF, WebP, BMP, and ICO open from the file picker or a path in the address bar.

**History**

- The history panel groups entries under Today, Yesterday, and older dates.

**Session restore**

- Turning off **Restore session on startup** now actually stops tabs from coming back (including from Obsidian’s saved leaf state).
- **Max tabs to restore** (default 5) limits how many tabs reopen after a restart.
- **Clear saved session** drops stored tabs and standalone page tabs without touching bookmarks or history.

**Tab bar**

- The loading spinner no longer draws on top of the tab icon.

## 1.1.0

First big release after 1.0.x: history, session restore, tab bar, standalone page tabs, and Obsidian 1.12.7 support.

## 1.0.x

Initial releases. Basic browser view with webview/iframe fallback.

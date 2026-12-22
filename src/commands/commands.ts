import { Notice } from "obsidian";
import type LocalHtmlBrowserPlugin from "../main";
import type { BrowserView } from "../ui/browser-view";

/** Register all plugin commands. */
export function registerCommands(plugin: LocalHtmlBrowserPlugin): void {
	/** Opens the browser first when needed. */
	const open = (id: string, name: string, run: (view: BrowserView) => void): void => {
		plugin.addCommand({
			id,
			name,
			callback: async () => {
				const view = await plugin.activateBrowserView();
				if (view) run(view);
			},
		});
	};

	/** Only offered while a browser pane exists. */
	const withView = (id: string, name: string, run: (view: BrowserView) => void): void => {
		plugin.addCommand({
			id,
			name,
			checkCallback: (checking) => {
				const view = plugin.getActiveBrowserView();
				if (!view) return false;
				if (!checking) run(view);
				return true;
			},
		});
	};

	/** Only offered while a page is open in the browser or a page tab. */
	const withPage = (id: string, name: string, run: () => Promise<void>): void => {
		plugin.addCommand({
			id,
			name,
			checkCallback: (checking) => {
				const url = plugin.getActiveWebPageView()?.getUrl() ?? plugin.getActiveBrowserView()?.getCurrentUrl();
				if (!url) return false;
				if (!checking) void run();
				return true;
			},
		});
	};

	open("open-browser", "Open browser", () => undefined);
	open("new-browser-tab", "New browser tab", (view) => view.createNewTab());
	open("reopen-closed-tab", "Reopen closed browser tab", (view) => view.reopenClosedTab());
	open("open-file", "Browser: Open file", (view) => void view.openFile());
	open("open-folder", "Browser: Open folder", (view) => void view.openFolder());
	open("show-history", "Browser: Show history", (view) => view.showHistoryPanel());
	open("show-bookmarks", "Browser: Show bookmarks", (view) => view.toggleBookmarksPanel());
	open("focus-address", "Browser: Focus address bar", (view) => view.focusAddress());

	withView("duplicate-tab", "Duplicate browser tab", (view) => view.duplicateActiveTab());
	withView("close-browser-tab", "Close browser tab", (view) => view.closeActiveTab());
	withView("rename-browser-tab", "Browser: Rename tab", (view) => view.renameActiveTab());
	withView("browser-back", "Browser: Go back", (view) => view.goBack());
	withView("browser-forward", "Browser: Go forward", (view) => view.goForward());
	withView("browser-reload", "Browser: Reload", (view) => view.reload());
	withView("browser-hard-reload", "Browser: Hard reload", (view) => view.reload(true));
	withView("browser-stop", "Browser: Stop loading", (view) => view.stopLoading());
	withView("find-in-page", "Browser: Find in page", (view) => view.openFind());
	withView("zoom-in", "Browser: Zoom in", (view) => view.zoom(1));
	withView("zoom-out", "Browser: Zoom out", (view) => view.zoom(-1));
	withView("zoom-reset", "Browser: Reset zoom", (view) => view.zoom(0));
	withView("print-page", "Browser: Print page", (view) => view.print());
	withView("toggle-devtools", "Browser: Toggle devtools", (view) => view.toggleDevTools());

	withPage("add-bookmark", "Browser: Bookmark current page", () => plugin.bookmarkCurrentPage());
	withPage("open-as-page", "Browser: Open as page", () => plugin.openCurrentAsPage());
	withPage("save-page-note", "Browser: Save page as note", () => plugin.saveCurrentAsNote());
	withPage("copy-markdown-link", "Browser: Copy Markdown link", () => plugin.copyMarkdownLink());
	withPage("save-screenshot", "Browser: Save screenshot to vault", () => plugin.saveScreenshot());
	withPage("open-externally", "Browser: Open in default browser", () => plugin.openCurrentExternally());

	plugin.addCommand({
		id: "clear-history",
		name: "Browser: Clear history",
		callback: async () => {
			plugin.historyManager.clear();
			await plugin.save();
			new Notice("History cleared");
		},
	});

	plugin.addCommand({
		id: "toggle-auto-refresh",
		name: "Browser: Toggle auto-refresh",
		callback: async () => {
			plugin.settings.autoRefresh = !plugin.settings.autoRefresh;
			await plugin.saveSettings();
			new Notice(`Auto-refresh ${plugin.settings.autoRefresh ? "on" : "off"}`);
		},
	});
}

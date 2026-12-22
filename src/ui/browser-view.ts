import { ItemView, Menu, Notice, Scope, WorkspaceLeaf, type ViewStateResult } from "obsidian";
import type LocalHtmlBrowserPlugin from "../main";
import { BROWSER_VIEW_TYPE, getTabDisplayTitle, parseBrowserViewState, type BrowserTab, type BrowserViewState } from "../types";
import { isPersistableBrowserUrl } from "../utils/browser-url";
import { BrowserManager } from "../browser/browser-manager";
import type { ShortcutName } from "../browser/guest-script";
import { TabManager } from "../tabs/tab-manager";
import { Toolbar } from "./toolbar";
import { rankSuggestions } from "./address-suggest";
import { TabBar } from "./tab-bar";
import { StatusBar } from "./status-bar";
import { HistoryPanel } from "./history-panel";
import { BookmarksPanel } from "./bookmarks-panel";
import { FindBar } from "./find-bar";
import { registerShortcuts } from "./shortcuts";
import { renderStartPage } from "./start-page";
import { DevToolsManager } from "../devtools/devtools-manager";
import { openFileDialog, openFolderDialog } from "./file-dialogs";
import { pathToFileUrl } from "../utils/paths";
import { getViewContentContainer } from "../utils/dom";

/** Tabbed browser. Every tab owns its page, history and scroll position. */
export class BrowserView extends ItemView {
	private tabManager = new TabManager();
	private managers = new Map<string, BrowserManager>();
	private toolbar: Toolbar | null = null;
	private tabBar: TabBar | null = null;
	private statusBar: StatusBar | null = null;
	private historyPanel: HistoryPanel | null = null;
	private bookmarksPanel: BookmarksPanel | null = null;
	private findBar: FindBar | null = null;
	private devTools: DevToolsManager;
	private content: HTMLElement | null = null;
	private pendingState: BrowserViewState | null = null;
	private persistTimer: number | null = null;

	constructor(leaf: WorkspaceLeaf, private plugin: LocalHtmlBrowserPlugin) {
		super(leaf);
		this.devTools = new DevToolsManager(() => plugin.settings.forwardConsoleLogs);
		this.scope = new Scope(this.app.scope);
		registerShortcuts(this.scope, (name) => this.handleShortcut(name));

		this.tabManager.onTabsChanged = (tabs, activeId) => {
			this.tabBar?.sync(tabs, activeId);
			this.schedulePersist();
		};
	}

	getViewType(): string {
		return BROWSER_VIEW_TYPE;
	}

	getDisplayText(): string {
		const tab = this.tabManager.getActiveTab();
		return tab ? getTabDisplayTitle(tab) : "Browser";
	}

	getIcon(): string {
		return "globe";
	}

	getState(): Record<string, unknown> {
		// Obsidian writes this to workspace.json, so incognito tabs must stay out of it.
		return this.plugin.settings.incognitoMode ? {} : { ...this.tabManager.serializeSession() };
	}

	async setState(state: Record<string, unknown>, _result: ViewStateResult): Promise<void> {
		this.pendingState = parseBrowserViewState(state);
	}

	async onOpen(): Promise<void> {
		const container = getViewContentContainer(this.containerEl);
		container.empty();
		container.addClass("local-html-browser-view-container");
		const root = container.createDiv({ cls: "local-html-browser-root" });

		this.toolbar = new Toolbar(root, {
			onBack: () => this.active()?.goBack(),
			onForward: () => this.active()?.goForward(),
			onReload: (ignoreCache) => this.active()?.reload(ignoreCache),
			onStop: () => this.active()?.stop(),
			onHome: () => this.navigateHome(),
			onNavigate: (input) => this.navigateTo(input),
			onToggleBookmark: () => this.toggleBookmark(),
			onToggleHistory: () => this.toggleHistory(),
			onMenu: (event) => this.showMenu(event),
			getSuggestions: (query) =>
				rankSuggestions(
					query,
					this.plugin.bookmarkManager.getBookmarks(),
					this.plugin.historyManager.getEntries(),
				),
		});

		this.historyPanel = new HistoryPanel(root, () => this.plugin.historyManager.getEntries(), {
			onOpenEntry: (url) => this.navigateTo(url),
			onDeleteEntry: (id) => {
				if (this.plugin.historyManager.removeEntry(id)) void this.plugin.save();
			},
			onClearAll: () => {
				this.plugin.historyManager.clear();
				void this.plugin.save();
				this.historyPanel?.render();
			},
		});
		this.bookmarksPanel = new BookmarksPanel(root, () => this.plugin.bookmarkManager.getBookmarks(), {
			onOpen: (url) => this.navigateTo(url),
			onRemove: (id) => {
				this.plugin.bookmarkManager.removeBookmark(id);
				void this.plugin.save();
				this.syncChrome();
			},
		});

		this.tabBar = new TabBar(root, {
			onSelectTab: (id) => this.selectTab(id),
			onCloseTab: (id) => this.closeTab(id),
			onDuplicateTab: (id) => this.duplicateTab(id),
			onNewTab: () => this.createNewTab(),
			onRenameTab: (id, title) => this.tabManager.renameTab(id, title),
			onResetTabTitle: (id) => this.tabManager.resetTabTitle(id),
			onTogglePin: (id) => this.tabManager.togglePin(id),
			onMoveTab: (from, to) => this.tabManager.moveTab(from, to),
			onCloseOtherTabs: (id) => {
				this.tabManager.closeOtherTabs(id);
				this.showActiveTab();
			},
			onCloseTabsToRight: (id) => {
				this.tabManager.closeTabsToRight(id);
				this.showActiveTab();
			},
		});

		this.findBar = new FindBar(root, () => this.active());
		this.content = root.createDiv({ cls: "local-html-browser-content" });
		this.statusBar = new StatusBar(root);
		this.statusBar.setVisible(this.plugin.settings.showStatusBar);

		if (this.restoreSession()) {
			this.showActiveTab();
		} else {
			this.createNewTab(this.plugin.settings.homeUrl);
		}
	}

	async onClose(): Promise<void> {
		if (this.persistTimer !== null) window.clearTimeout(this.persistTimer);
		this.persistTimer = null;
		await this.plugin.saveBrowserSession(this.tabManager.serializeSession());
		for (const manager of this.managers.values()) manager.destroy();
		this.managers.clear();
		this.content = null;
	}

	/** Navigate the active tab to whatever was typed or passed in. */
	navigateTo(input: string): void {
		const tab = this.tabManager.getActiveTab();
		const url = this.plugin.normalizeInput(input);
		if (!url || !tab) return;
		this.historyPanel?.hide();
		this.bookmarksPanel?.hide();
		this.managerFor(tab).loadUrl(url);
		this.syncChrome();
	}

	createNewTab(input = ""): void {
		const url = input ? this.plugin.normalizeInput(input) : "";
		this.tabManager.createTab();
		this.showActiveTab();
		if (url) this.navigateTo(url);
		else this.toolbar?.focusAddress();
	}

	/** Open a URL in a new tab, reusing the active one when it is still empty. */
	openUrl(url: string): void {
		const tab = this.tabManager.getActiveTab();
		if (tab && !tab.url && !this.managers.get(tab.id)?.getUrl()) this.navigateTo(url);
		else this.createNewTab(url);
	}

	closeActiveTab(): void {
		const tab = this.tabManager.getActiveTab();
		if (tab) this.closeTab(tab.id);
	}

	reopenClosedTab(): void {
		if (this.tabManager.reopenClosedTab()) this.showActiveTab();
	}

	duplicateActiveTab(): void {
		const tab = this.tabManager.getActiveTab();
		if (tab) this.duplicateTab(tab.id);
	}

	renameActiveTab(): void {
		const tab = this.tabManager.getActiveTab();
		if (tab) this.tabBar?.startRename(tab.id);
	}

	goBack(): void {
		this.active()?.goBack();
	}

	goForward(): void {
		this.active()?.goForward();
	}

	reload(ignoreCache = false): void {
		this.active()?.reload(ignoreCache);
	}

	stopLoading(): void {
		this.active()?.stop();
	}

	toggleDevTools(): void {
		if (!this.active()?.toggleDevTools()) new Notice("Open a page first. Developer tools need webview mode.");
	}

	openFind(): void {
		this.findBar?.open();
	}

	focusAddress(): void {
		this.toolbar?.focusAddress();
	}

	zoom(direction: 1 | -1 | 0): void {
		const zoom = this.active()?.stepZoom(direction);
		if (zoom !== undefined) this.statusBar?.setStatus(`Zoom ${Math.round(zoom * 100)}%`);
	}

	print(): void {
		this.active()?.print();
	}

	capture(): Promise<ArrayBuffer | null> {
		return this.active()?.capture() ?? Promise.resolve(null);
	}

	getCurrentUrl(): string {
		return this.active()?.getUrl() ?? "";
	}

	getCurrentTitle(): string {
		return this.active()?.getTitle() ?? "";
	}

	showHistoryPanel(): void {
		this.bookmarksPanel?.hide();
		this.historyPanel?.show();
	}

	toggleBookmarksPanel(): void {
		this.historyPanel?.hide();
		this.bookmarksPanel?.toggle();
	}

	applySettings(): void {
		this.statusBar?.setVisible(this.plugin.settings.showStatusBar);
		for (const manager of this.managers.values()) manager.applySettings();
	}

	/** Called when a file in the vault was saved. */
	reloadTabsShowing(url: string): void {
		for (const manager of this.managers.values()) {
			if (manager.getUrl().split(/[?#]/)[0] === url) manager.reload();
		}
	}

	handleShortcut(name: ShortcutName): boolean {
		const actions: Record<ShortcutName, () => void> = {
			"new-tab": () => this.createNewTab(),
			"close-tab": () => this.closeActiveTab(),
			"reopen-tab": () => this.reopenClosedTab(),
			"next-tab": () => this.selectAdjacentTab(1),
			"previous-tab": () => this.selectAdjacentTab(-1),
			"focus-address": () => this.focusAddress(),
			find: () => this.openFind(),
			reload: () => this.reload(),
			"hard-reload": () => this.reload(true),
			"zoom-in": () => this.zoom(1),
			"zoom-out": () => this.zoom(-1),
			"zoom-reset": () => this.zoom(0),
			back: () => this.goBack(),
			forward: () => this.goForward(),
		};
		// Alt+Arrow moves the cursor by word on some systems; leave text fields alone.
		const focused = this.containerEl.ownerDocument.activeElement;
		if ((name === "back" || name === "forward") && focused?.matches("input, textarea")) return false;
		actions[name]();
		return true;
	}

	private active(): BrowserManager | null {
		return this.managers.get(this.tabManager.getActiveTabId() ?? "") ?? null;
	}

	private isActive(tabId: string): boolean {
		return this.tabManager.getActiveTabId() === tabId;
	}

	private managerFor(tab: BrowserTab): BrowserManager {
		const existing = this.managers.get(tab.id);
		if (existing) return existing;
		if (!this.content) throw new Error("The browser view is closed.");

		const id = tab.id;
		const manager = new BrowserManager(this.content, this.plugin.settings, {
			onLoadingChange: (isLoading) => {
				this.tabManager.updateTab(id, { isLoading });
				if (this.isActive(id)) this.toolbar?.setLoading(isLoading);
			},
			onNavigate: (url, record) => {
				this.tabManager.updateTab(id, { url });
				if (record) this.plugin.recordVisit(url, "");
				if (this.isActive(id)) this.syncChrome();
				if (this.historyPanel?.isVisible()) this.historyPanel.render();
			},
			onTitleChange: (title) => {
				this.tabManager.updateTab(id, { title });
				this.plugin.historyManager.updateTitleForUrl(manager.getUrl(), title);
				if (this.isActive(id)) {
					this.statusBar?.setStatus(title);
					this.plugin.refreshTabHeader(this.leaf);
				}
			},
			onFaviconChange: (favicon) => this.tabManager.updateTab(id, { favicon }),
			onHistoryStateChange: (back, forward) => {
				if (this.isActive(id)) this.toolbar?.setNavState(back, forward);
			},
			onConsoleMessage: (message) => this.devTools.handleConsoleMessage(message),
			onOpenInNewTab: (url) => this.createNewTab(url),
			onShortcut: (name) => this.handleShortcut(name),
			onFindResult: (current, total) => {
				if (this.isActive(id)) this.findBar?.setResult(current, total);
			},
			onOpenExternally: (url) => void this.plugin.openExternally(url),
			onEngineChange: (type) => this.statusBar?.setEngine(type),
		});
		this.managers.set(id, manager);
		return manager;
	}

	/** Bring the active tab forward, loading it if this is the first time it is shown. */
	private showActiveTab(): void {
		const tab = this.tabManager.getActiveTab();
		if (!tab || !this.content) return;

		const live = new Set(this.tabManager.getTabs().map((item) => item.id));
		for (const [id, manager] of this.managers) {
			if (live.has(id)) continue;
			manager.destroy();
			this.managers.delete(id);
		}

		this.findBar?.close();
		const isNew = !this.managers.has(tab.id);
		const manager = this.managerFor(tab);
		for (const [id, other] of this.managers) other.setVisible(id === tab.id);

		if (isNew) {
			if (isPersistableBrowserUrl(tab.url)) manager.loadUrl(tab.url, false);
			else this.showStartPage(manager);
		}
		this.syncChrome();
	}

	private showStartPage(manager: BrowserManager): void {
		manager.showPage((el) =>
			renderStartPage(el, {
				bookmarks: this.plugin.bookmarkManager.getBookmarks(),
				history: this.plugin.historyManager.getEntries(),
				onOpen: (url) => this.navigateTo(url),
				onOpenFile: () => void this.openFile(),
				onOpenFolder: () => void this.openFolder(),
			}),
		);
	}

	private syncChrome(): void {
		const manager = this.active();
		const tab = this.tabManager.getActiveTab();
		if (!manager || !tab) return;
		const url = manager.getUrl();
		this.toolbar?.setUrl(url);
		this.toolbar?.setLoading(tab.isLoading);
		this.toolbar?.setBookmarked(this.plugin.bookmarkManager.isBookmarked(url));
		this.toolbar?.setNavState(manager.canGoBack(), manager.canGoForward());
		this.statusBar?.setEngine(manager.getEngineType());
		this.statusBar?.setStatus(getTabDisplayTitle(tab));
		this.plugin.refreshTabHeader(this.leaf);
	}

	private restoreSession(): boolean {
		if (!this.plugin.settings.restoreSessionOnStartup) return false;
		const state =
			this.pendingState ??
			this.plugin.getBrowserSession() ??
			parseBrowserViewState(this.leaf.getViewState().state);
		this.pendingState = null;
		if (!state || state.tabs.length === 0) return false;

		const limit = Math.max(1, this.plugin.settings.maxRestoredTabs || 5);
		const active = state.tabs[state.activeTabIndex] ?? state.tabs[0];
		// Keep the active and pinned tabs when the list is longer than the limit.
		const tabs = [...state.tabs];
		for (let i = tabs.length - 1; i >= 0 && tabs.length > limit; i--) {
			if (tabs[i] !== active && !tabs[i].pinned) tabs.splice(i, 1);
		}
		return this.tabManager.restoreSession(tabs, tabs.indexOf(active));
	}

	private selectTab(tabId: string): void {
		if (this.isActive(tabId)) return;
		this.tabManager.setActiveTab(tabId);
		this.showActiveTab();
	}

	private selectAdjacentTab(direction: 1 | -1): void {
		const tabs = this.tabManager.getTabs();
		const index = this.tabManager.getTabIndex(this.tabManager.getActiveTabId() ?? "");
		const next = tabs[(index + direction + tabs.length) % tabs.length];
		if (next) this.selectTab(next.id);
	}

	private closeTab(tabId: string): void {
		const tab = this.tabManager.getTabs().find((item) => item.id === tabId);
		if (tab?.pinned) {
			new Notice("This tab is pinned. Unpin it to close it.");
			return;
		}
		const wasLast = this.tabManager.getTabs().length === 1;
		if (wasLast && !tab?.url) {
			this.leaf.detach();
			return;
		}
		this.tabManager.closeTab(tabId);
		if (wasLast) this.createNewTab();
		else this.showActiveTab();
	}

	private duplicateTab(tabId: string): void {
		if (this.tabManager.duplicateTab(tabId)) this.showActiveTab();
	}

	private navigateHome(): void {
		const manager = this.active();
		if (this.plugin.settings.homeUrl) {
			this.navigateTo(this.plugin.settings.homeUrl);
		} else if (manager) {
			this.showStartPage(manager);
			this.syncChrome();
		}
	}

	private toggleHistory(): void {
		this.bookmarksPanel?.hide();
		this.historyPanel?.toggle();
	}

	private toggleBookmark(): void {
		const url = this.getCurrentUrl();
		if (!url) return;
		const bookmarks = this.plugin.bookmarkManager;
		const existing = bookmarks.getBookmarks().find((bookmark) => bookmark.url === url);
		if (existing) bookmarks.removeBookmark(existing.id);
		else bookmarks.addBookmark(url, this.getCurrentTitle() || url);
		void this.plugin.save();
		this.syncChrome();
	}

	async openFile(): Promise<void> {
		const path = await openFileDialog();
		if (path) this.navigateTo(pathToFileUrl(path));
	}

	async openFolder(): Promise<void> {
		const path = await openFolderDialog();
		if (path) this.navigateTo(pathToFileUrl(path));
	}

	private showMenu(event: MouseEvent): void {
		const menu = new Menu();
		const hasPage = Boolean(this.getCurrentUrl());
		const add = (title: string, icon: string, onClick: () => void, needsPage = false): void => {
			menu.addItem((item) => item.setTitle(title).setIcon(icon).setDisabled(needsPage && !hasPage).onClick(onClick));
		};
		add("New tab", "plus", () => this.createNewTab());
		add("Open file", "file", () => void this.openFile());
		add("Open folder", "folder", () => void this.openFolder());
		add("Bookmarks", "star", () => this.toggleBookmarksPanel());
		menu.addSeparator();
		add("Find in page", "search", () => this.openFind(), true);
		add("Zoom in", "zoom-in", () => this.zoom(1), true);
		add("Zoom out", "zoom-out", () => this.zoom(-1), true);
		add("Reset zoom", "maximize", () => this.zoom(0), true);
		add("Hard reload", "refresh-cw", () => this.reload(true), true);
		add("Print", "printer", () => this.print(), true);
		menu.addSeparator();
		add("Open as page", "layout", () => void this.plugin.openCurrentAsPage(), true);
		add("Save as note", "file-plus", () => void this.plugin.saveCurrentAsNote(), true);
		add("Copy Markdown link", "link", () => void this.plugin.copyMarkdownLink(), true);
		add("Save screenshot to vault", "camera", () => void this.plugin.saveScreenshot(), true);
		add("Open in default browser", "external-link", () => void this.plugin.openExternally(this.getCurrentUrl()), true);
		menu.addSeparator();
		add("Developer tools", "code", () => this.toggleDevTools(), true);
		menu.showAtMouseEvent(event);
	}

	private schedulePersist(): void {
		if (this.persistTimer !== null) window.clearTimeout(this.persistTimer);
		this.persistTimer = window.setTimeout(() => {
			this.persistTimer = null;
			void this.plugin.saveBrowserSession(this.tabManager.serializeSession());
		}, 1200);
	}
}

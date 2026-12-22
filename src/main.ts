import { FileSystemAdapter, Menu, Notice, Plugin, TAbstractFile, TFile, WorkspaceLeaf, normalizePath } from "obsidian";
import {
	BROWSER_VIEW_TYPE,
	WEB_PAGE_VIEW_TYPE,
	DEFAULT_SETTINGS,
	type BrowserPluginSettings,
	type BrowserSessionSnapshot,
	type PersistedWebPage,
} from "./types";
import { BrowserView } from "./ui/browser-view";
import { WebPageView } from "./ui/web-page-view";
import { BrowserSettingTab } from "./settings/settings-tab";
import { HistoryManager } from "./history/history-manager";
import { BookmarkManager } from "./bookmarks/bookmark-manager";
import { registerCommands } from "./commands/commands";
import { detectCompatibility } from "./browser/compatibility";
import { parsePluginData, type PluginData } from "./utils/plugin-data";
import { getElectron } from "./utils/electron";
import { setPermissionPrompt } from "./utils/session";
import { confirmDialog } from "./ui/confirm-modal";
import { fileUrlToPath, normalizeInputToUrl, pathToFileUrl } from "./utils/paths";
import { buildWebpageFileContent, pageNoteExtension, parsePageNote } from "./page-notes/page-notes";

const BROWSABLE = /^(html?|svg|xml|md|markdown|txt|png|jpe?g|gif|webp|bmp|ico)$/i;

/** Local HTML Browser — a Chromium browser pane for local files and websites. */
export default class LocalHtmlBrowserPlugin extends Plugin {
	settings: BrowserPluginSettings = { ...DEFAULT_SETTINGS };
	historyManager = new HistoryManager();
	bookmarkManager = new BookmarkManager();
	private browserSession: BrowserSessionSnapshot | null = null;
	private openPages: PersistedWebPage[] = [];
	private saving: Promise<void> = Promise.resolve();

	async onload(): Promise<void> {
		const data = parsePluginData(await this.loadData());
		Object.assign(this.settings, data.settings);
		this.historyManager.deserialize(data.history ?? []);
		this.bookmarkManager.deserialize(data.bookmarks ?? []);
		this.browserSession = data.session ?? null;
		this.openPages = data.openPages ?? [];

		if (!detectCompatibility(this.app).webviewAvailable) {
			new Notice("Local HTML browser: webview is unavailable, so pages open in a limited fallback.", 10000);
		}

		setPermissionPrompt(({ origin, action }) =>
			confirmDialog(this.app, {
				title: "Permission request",
				text: `${origin} wants to ${action}.`,
				confirm: "Allow",
				cancel: "Block",
			}),
		);

		this.registerView(BROWSER_VIEW_TYPE, (leaf) => new BrowserView(leaf, this));
		this.registerView(WEB_PAGE_VIEW_TYPE, (leaf) => new WebPageView(leaf, this));
		this.registerExtensions([pageNoteExtension()], WEB_PAGE_VIEW_TYPE);
		if (this.settings.openVaultHtmlAsPage) {
			try {
				this.registerExtensions(["html", "htm"], WEB_PAGE_VIEW_TYPE);
			} catch {
				console.warn("[Local HTML Browser] Another plugin already opens .html files.");
			}
		}

		this.addRibbonIcon("globe", "Open local HTML browser", () => {
			void this.activateBrowserView();
		});
		registerCommands(this);
		this.addSettingTab(new BrowserSettingTab(this.app, this));

		this.registerEvent(
			this.app.workspace.on("file-open", (file) => {
				if (file) void this.openMarkdownPageNote(file);
			}),
		);
		this.registerEvent(this.app.workspace.on("file-menu", (menu, file) => this.addFileMenu(menu, file)));
		this.registerEvent(
			this.app.vault.on("modify", (file) => {
				// Folder watching already covers this when auto refresh is on.
				if (!this.settings.refreshOnSave || (this.settings.autoRefresh && this.settings.watchFileChanges)) return;
				const url = this.fileToUrl(file);
				if (!url) return;
				for (const view of this.views(BrowserView)) view.reloadTabsShowing(url);
				for (const view of this.views(WebPageView)) {
					if (view.getUrl().split(/[?#]/)[0] === url) view.reload();
				}
			}),
		);

		this.app.workspace.onLayoutReady(() => void this.restoreOnStartup());
	}

	onunload(): void {
		void this.save();
	}

	/** Write everything the plugin stores. Writes are queued so none can overwrite another. */
	save(): Promise<void> {
		this.saving = this.saving
			.catch(() => undefined)
			.then(() => {
				const data: PluginData = {
					settings: this.settings,
					history: this.historyManager.serialize(),
					bookmarks: this.bookmarkManager.serialize(),
					openPages: this.openPages,
				};
				if (this.browserSession) data.session = this.browserSession;
				return this.saveData(data);
			});
		return this.saving;
	}

	/** Save settings and apply them to open pages. */
	async saveSettings(): Promise<void> {
		await this.save();
		for (const view of this.views(BrowserView)) view.applySettings();
		for (const view of this.views(WebPageView)) view.applySettings();
	}

	getBrowserSession(): BrowserSessionSnapshot | null {
		return this.browserSession;
	}

	async saveBrowserSession(snapshot: BrowserSessionSnapshot): Promise<void> {
		if (this.settings.incognitoMode) return;
		this.browserSession = { ...snapshot, savedAt: Date.now() };
		await this.save();
	}

	/** Drop saved tabs and pages so the next launch does not restore them. */
	async clearSavedSession(): Promise<void> {
		this.browserSession = null;
		this.openPages = [];
		await this.save();
	}

	recordVisit(url: string, title: string): void {
		if (this.settings.incognitoMode) return;
		this.historyManager.addEntry(url, title);
	}

	registerOpenPage(page: PersistedWebPage): void {
		if (this.settings.incognitoMode) return;
		const index = this.openPages.findIndex((entry) =>
			page.sourcePath ? entry.sourcePath === page.sourcePath : entry.url === page.url,
		);
		if (index >= 0) this.openPages[index] = page;
		else this.openPages.push(page);
		void this.save();
	}

	unregisterOpenPage(url: string, sourcePath?: string): void {
		const remaining = this.openPages.filter((entry) =>
			sourcePath ? entry.sourcePath !== sourcePath : entry.url !== url,
		);
		if (remaining.length === this.openPages.length) return;
		this.openPages = remaining;
		void this.save();
	}

	/** Turn typed text into a URL: paths, vault-relative paths, hosts, or a web search. */
	normalizeInput(input: string): string {
		const adapter = this.app.vault.adapter;
		return normalizeInputToUrl(input, {
			searchUrl: this.settings.searchUrl,
			basePath: adapter instanceof FileSystemAdapter ? adapter.getBasePath() : undefined,
		});
	}

	async activateBrowserView(): Promise<BrowserView | null> {
		const { workspace } = this.app;
		let leaf = workspace.getLeavesOfType(BROWSER_VIEW_TYPE)[0];
		if (!leaf) {
			leaf = this.getFreeLeaf();
			await leaf.setViewState({ type: BROWSER_VIEW_TYPE, active: true });
		}
		await workspace.revealLeaf(leaf);
		return leaf.view instanceof BrowserView ? leaf.view : null;
	}

	/** Open a URL in the tabbed browser. */
	async openInBrowser(url: string): Promise<void> {
		const view = await this.activateBrowserView();
		view?.openUrl(url);
	}

	/** Open a URL as its own Obsidian tab. */
	async openWebPage(url: string, title = "", sourcePath?: string, active = true): Promise<void> {
		if (!/^(https?|file):/i.test(url)) {
			new Notice("This page cannot be opened as a standalone tab.");
			return;
		}
		const leaf = this.getFreeLeaf();
		await leaf.setViewState({ type: WEB_PAGE_VIEW_TYPE, state: { url, title, sourcePath }, active });
		if (active) await this.app.workspace.revealLeaf(leaf);
	}

	async openCurrentAsPage(): Promise<void> {
		const page = this.currentPage();
		if (!page) return;
		const file = this.settings.incognitoMode ? null : await this.savePageNote(page.url, page.title);
		await this.openWebPage(page.url, page.title, file?.path);
	}

	async saveCurrentAsNote(): Promise<void> {
		const page = this.currentPage();
		if (!page) return;
		const file = await this.savePageNote(page.url, page.title);
		if (file) new Notice(`Saved page note: ${file.path}`);
	}

	async savePageNote(url: string, title: string): Promise<TFile | null> {
		if (!url) return null;
		const { vault } = this.app;
		const folder = normalizePath(this.settings.pageNotesFolder || "/");
		const name = title.replace(/[\\/:*?"<>|#^[\]]/g, "-").replace(/^\.+/, "").trim().slice(0, 120) || "Web page";
		try {
			if (folder !== "/" && !vault.getAbstractFileByPath(folder)) await vault.createFolder(folder);
			const content = buildWebpageFileContent(url, title);

			// Update the note for this address; never overwrite a note for a different one.
			for (let n = 1; ; n++) {
				const path = normalizePath(`${folder}/${name}${n > 1 ? ` ${n}` : ""}.${pageNoteExtension()}`);
				const existing = vault.getAbstractFileByPath(path);
				if (!existing) return await vault.create(path, content);
				if (!(existing instanceof TFile)) continue;
				if ((await parsePageNote(this.app, existing))?.url !== url) continue;
				await vault.modify(existing, content);
				return existing;
			}
		} catch (error) {
			new Notice(`Could not save page note: ${error instanceof Error ? error.message : String(error)}`);
			return null;
		}
	}

	async bookmarkCurrentPage(): Promise<void> {
		const page = this.currentPage();
		if (!page) return;
		this.bookmarkManager.addBookmark(page.url, page.title);
		await this.save();
		new Notice("Bookmark added");
	}

	async openCurrentExternally(): Promise<void> {
		const page = this.currentPage();
		if (page) await this.openExternally(page.url);
	}

	async copyMarkdownLink(): Promise<void> {
		const page = this.currentPage();
		if (!page) return;
		const label = page.title.replace(/([[\]\\])/g, "\\$1");
		const target = page.url.replace(/\(/g, "%28").replace(/\)/g, "%29").replace(/ /g, "%20");
		await navigator.clipboard.writeText(`[${label}](${target})`);
		new Notice("Link copied");
	}

	async saveScreenshot(): Promise<void> {
		const view = this.getActiveWebPageView() ?? this.getActiveBrowserView();
		const image = await view?.capture();
		if (!image) {
			new Notice("Nothing to capture. Open a page first.");
			return;
		}
		const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-");
		const path = await this.app.fileManager.getAvailablePathForAttachment(`Page screenshot ${stamp}.png`);
		const file = await this.app.vault.createBinary(path, image);
		new Notice(`Saved ${file.path}`);
	}

	/** Hand a URL to the operating system's browser. */
	async openExternally(url: string): Promise<void> {
		const shell = getElectron()?.shell;
		const path = fileUrlToPath(url);
		try {
			if (path) {
				const problem = await shell?.openPath(path);
				if (problem) new Notice(problem);
			} else if (/^(https?|mailto|tel):/i.test(url)) {
				await shell?.openExternal(url);
			}
		} catch (error) {
			new Notice(`Could not open the page: ${error instanceof Error ? error.message : String(error)}`);
		}
	}

	getActiveBrowserView(): BrowserView | null {
		return this.app.workspace.getActiveViewOfType(BrowserView) ?? this.views(BrowserView)[0] ?? null;
	}

	getActiveWebPageView(): WebPageView | null {
		return this.app.workspace.getActiveViewOfType(WebPageView);
	}

	/** Update the title Obsidian shows for a leaf. Not in the public typings. */
	refreshTabHeader(leaf: WorkspaceLeaf): void {
		(leaf as WorkspaceLeaf & { updateHeader?: () => void }).updateHeader?.();
	}

	/** The page the user is looking at, preferring a standalone page tab. */
	private currentPage(): { url: string; title: string } | null {
		const page = this.getActiveWebPageView();
		const browser = this.getActiveBrowserView();
		const url = page?.getUrl() ?? browser?.getCurrentUrl() ?? "";
		if (!url) {
			new Notice("Open a page first.");
			return null;
		}
		return { url, title: (page?.getTitle() ?? browser?.getCurrentTitle()) || "Web page" };
	}

	private views<T>(type: new (...args: never[]) => T): T[] {
		const found: T[] = [];
		for (const viewType of [BROWSER_VIEW_TYPE, WEB_PAGE_VIEW_TYPE]) {
			for (const leaf of this.app.workspace.getLeavesOfType(viewType)) {
				if (leaf.view instanceof type) found.push(leaf.view);
			}
		}
		return found;
	}

	/** Reuse an empty tab, otherwise add one. Never replaces an open note. */
	private getFreeLeaf(): WorkspaceLeaf {
		const recent = this.app.workspace.getMostRecentLeaf();
		return recent?.view.getViewType() === "empty" ? recent : this.app.workspace.getLeaf("tab");
	}

	private fileToUrl(file: TAbstractFile): string | null {
		const adapter = this.app.vault.adapter;
		return adapter instanceof FileSystemAdapter ? pathToFileUrl(adapter.getFullPath(file.path)) : null;
	}

	private addFileMenu(menu: Menu, file: TAbstractFile): void {
		const url = this.fileToUrl(file);
		if (!url) return;
		const isPageNote = file instanceof TFile && file.extension === pageNoteExtension();
		if (file instanceof TFile && !isPageNote && !BROWSABLE.test(file.extension)) return;
		menu.addItem((item) =>
			item
				.setTitle("Open in local HTML browser")
				.setIcon("globe")
				.onClick(async () => {
					const target = isPageNote ? (await parsePageNote(this.app, file))?.url : url;
					if (target) await this.openInBrowser(target);
				}),
		);
	}

	private async restoreOnStartup(): Promise<void> {
		if (!this.settings.restoreSessionOnStartup) return;
		const { workspace } = this.app;
		if (this.browserSession?.tabs.length && workspace.getLeavesOfType(BROWSER_VIEW_TYPE).length === 0) {
			const leaf = this.getFreeLeaf();
			await leaf.setViewState({ type: BROWSER_VIEW_TYPE, active: false });
		}

		const isOpen = (page: PersistedWebPage): boolean =>
			workspace.getLeavesOfType(WEB_PAGE_VIEW_TYPE).some((leaf) => {
				const state = leaf.getViewState().state ?? {};
				return page.sourcePath
					? state.sourcePath === page.sourcePath || state.file === page.sourcePath
					: state.url === page.url;
			});
		const limit = Math.max(1, this.settings.maxRestoredTabs || 5);
		for (const page of this.openPages.slice(0, limit)) {
			if (!isOpen(page)) await this.openWebPage(page.url, page.title, page.sourcePath, false);
		}
	}

	/** Markdown notes with `browser-page: true` and a `url` open as live pages. */
	private async openMarkdownPageNote(file: TFile): Promise<void> {
		if (file.extension !== "md") return;
		const data = await parsePageNote(this.app, file);
		if (!data) return;
		// Obsidian ignores a view change while the note is still opening, so try until it takes.
		for (let attempt = 0; attempt < 20; attempt++) {
			await new Promise((resolve) => window.setTimeout(resolve, 25));
			const leaf = this.app.workspace.getMostRecentLeaf();
			if (!leaf) return;
			if (leaf.view.getViewType() === WEB_PAGE_VIEW_TYPE) return;
			if (leaf.getViewState().state?.file !== file.path) continue;
			await leaf.setViewState({
				type: WEB_PAGE_VIEW_TYPE,
				state: { url: data.url, title: data.title, sourcePath: file.path },
				active: true,
			});
		}
	}
}

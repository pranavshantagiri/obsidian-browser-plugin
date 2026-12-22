import { setIcon } from "obsidian";
import type { BrowserEngineType, BrowserPluginSettings, ConsoleMessage } from "../types";
import { buildWebPreferences, detectCompatibility, getUserAgent } from "./compatibility";
import type { BrowserEngine, EngineEvents } from "./engine";
import type { GuestMessage, ShortcutName } from "./guest-script";
import { IframeFallbackEngine } from "./iframe-fallback";
import { WebviewEngine } from "./webview-engine";
import { getFs, getPath } from "../utils/electron";
import { FileWatcher } from "../utils/file-watcher";
import { markdownToHtml } from "../utils/markdown";
import { fileUrlToPath, isExternalUrl, pathKind, pathToFileUrl } from "../utils/paths";
import { applySessionPolicy, getPartition } from "../utils/session";

/**
 * Local pages may need web security off (ES modules and fetch over file://).
 * Websites never run with it off, so the two are kept in separate engines.
 */
type Zone = "local" | "web";

export interface BrowserManagerEvents {
	onLoadingChange(loading: boolean): void;
	/** `record` is false for back, forward, reload and restore. */
	onNavigate(url: string, record: boolean): void;
	onTitleChange(title: string): void;
	onFaviconChange(favicon: string): void;
	onHistoryStateChange(canGoBack: boolean, canGoForward: boolean): void;
	onConsoleMessage(message: ConsoleMessage): void;
	onOpenInNewTab(url: string): void;
	onShortcut(name: ShortcutName): void;
	onFindResult(active: number, total: number): void;
	onOpenExternally(url: string): void;
	onEngineChange(type: BrowserEngineType): void;
}

const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];

/** One browsing surface: a web page, folder listing, or error, with a single history. */
export class BrowserManager {
	private stage: HTMLElement;
	private engine: BrowserEngine | null = null;
	private engineZone: Zone | null = null;
	private engineKey = "";
	private overlay: HTMLElement | null = null;
	/** True while the page on screen is drawn by the plugin instead of the engine. */
	private virtual = true;
	private currentUrl = "";
	private title = "";
	/** URLs reached through a different engine or a virtual page. */
	private crossBack: string[] = [];
	private crossForward: string[] = [];
	/** Generated data: URLs and the Markdown files they stand for. */
	private documents = new Map<string, string>();
	private quiet = false;
	private lastQuietLoad = 0;
	private loadId = 0;
	private zoom = 1;
	/** Page the current favicon belongs to. */
	private iconUrl = "";
	private watcher: FileWatcher;
	private destroyed = false;
	private stopWatchingWindow: () => void;

	constructor(
		container: HTMLElement,
		private settings: BrowserPluginSettings,
		private events: BrowserManagerEvents,
	) {
		this.stage = container.createDiv({ cls: "local-html-browser-stage" });
		// A webview belongs to the window it was created in, so make a new one after a move.
		this.stopWatchingWindow = this.stage.onWindowMigrated(() => this.rebuildEngine());
		this.watcher = new FileWatcher(() => {
			if (this.settings.autoRefresh && this.settings.watchFileChanges) this.reload();
		});
	}

	setVisible(visible: boolean): void {
		this.stage.toggleClass("is-hidden", !visible);
	}

	/** Load a URL. `record` false keeps it out of the user's history (restore, refresh). */
	loadUrl(url: string, record = true): void {
		if (!url) return;
		this.crossForward = [];
		this.open(url, { quiet: !record, crossed: true });
	}

	/** Show plugin-drawn content such as the start page. */
	showPage(render: (el: HTMLElement) => void): void {
		if (this.currentUrl) this.crossBack.push(this.currentUrl);
		this.loadId++;
		this.engine?.stop();
		this.currentUrl = "";
		this.title = "";
		this.virtual = true;
		this.watcher.stop();
		render(this.createOverlay("local-html-browser-start"));
		this.events.onLoadingChange(false);
		this.emitHistoryState();
	}

	goBack(): void {
		if (!this.virtual && this.engine?.canGoBack()) {
			this.beginQuiet();
			this.removeOverlay();
			this.engine.goBack();
			return;
		}
		const url = this.crossBack.pop();
		if (!url) return;
		if (this.currentUrl) this.crossForward.push(this.currentUrl);
		this.open(url, { quiet: true, crossed: false });
	}

	goForward(): void {
		if (!this.virtual && this.engine?.canGoForward()) {
			this.beginQuiet();
			this.removeOverlay();
			this.engine.goForward();
			return;
		}
		const url = this.crossForward.pop();
		if (!url) return;
		if (this.currentUrl) this.crossBack.push(this.currentUrl);
		this.open(url, { quiet: true, crossed: false });
	}

	canGoBack(): boolean {
		return (!this.virtual && (this.engine?.canGoBack() ?? false)) || this.crossBack.length > 0;
	}

	canGoForward(): boolean {
		return (!this.virtual && (this.engine?.canGoForward() ?? false)) || this.crossForward.length > 0;
	}

	reload(ignoreCache = false): void {
		if (!this.currentUrl) return;
		if (this.virtual || this.overlay || !this.engine || this.isMarkdown(this.currentUrl)) {
			this.open(this.currentUrl, { quiet: true, crossed: false, sameEntry: true });
			return;
		}
		this.beginQuiet();
		this.engine.reload(ignoreCache);
	}

	stop(): void {
		this.engine?.stop();
		this.events.onLoadingChange(false);
	}

	getUrl(): string {
		return this.currentUrl;
	}

	getTitle(): string {
		return this.title;
	}

	getEngineType(): BrowserEngineType {
		return this.engine?.type ?? detectCompatibility().engineRecommendation;
	}

	toggleDevTools(): boolean {
		return !this.virtual && (this.engine?.toggleDevTools() ?? false);
	}

	find(text: string, forward: boolean, next: boolean): void {
		if (!text) {
			this.engine?.stopFind();
			this.events.onFindResult(0, 0);
			return;
		}
		this.engine?.find(text, forward, next);
	}

	stopFind(): void {
		this.engine?.stopFind();
	}

	getZoom(): number {
		return this.zoom;
	}

	/** Step the zoom level: 1 in, -1 out, 0 reset. */
	stepZoom(direction: 1 | -1 | 0): number {
		if (direction === 0) this.zoom = 1;
		else if (direction > 0) this.zoom = ZOOM_STEPS.find((step) => step > this.zoom + 0.001) ?? this.zoom;
		else this.zoom = [...ZOOM_STEPS].reverse().find((step) => step < this.zoom - 0.001) ?? this.zoom;
		this.engine?.setZoom(this.zoom);
		return this.zoom;
	}

	print(): void {
		if (!this.virtual) this.engine?.print();
	}

	async capture(): Promise<ArrayBuffer | null> {
		return this.virtual || !this.engine ? null : this.engine.capture();
	}

	focus(): void {
		if (!this.virtual) this.engine?.focus();
	}

	/** Re-read settings; rebuild the engine when an engine-level option changed. */
	applySettings(): void {
		if (this.engine && this.engineZone && this.engineKey !== this.buildEngineKey(this.engineZone)) {
			this.rebuildEngine();
		}
		this.updateWatcher();
	}

	private rebuildEngine(): void {
		if (!this.engine) return;
		this.dropEngine();
		if (this.currentUrl && !this.virtual) this.open(this.currentUrl, { quiet: true, crossed: false, sameEntry: true });
	}

	destroy(): void {
		this.destroyed = true;
		this.stopWatchingWindow();
		this.loadId++;
		this.watcher.stop();
		this.dropEngine();
		this.stage.remove();
	}

	private open(url: string, options: { quiet: boolean; crossed: boolean; sameEntry?: boolean }): void {
		const id = ++this.loadId;
		const previous = this.currentUrl;
		const path = fileUrlToPath(url);
		const kind = path === null ? null : pathKind(path);
		const zone: Zone = path !== null ? "local" : "web";

		if (!/^(https?|file|about):/i.test(url)) {
			this.showError(url, "This address cannot be opened", "Only web addresses and local files are supported.", false);
			return;
		}

		const leaveCurrent = (toVirtual: boolean): void => {
			const crossing = toVirtual || this.virtual || this.engineZone !== zone;
			if (crossing) this.engine?.clearHistoryOnNextLoad();
			if (crossing && options.crossed && previous && previous !== url) this.crossBack.push(previous);
		};

		if (path !== null && kind === "directory") {
			leaveCurrent(true);
			this.engine?.stop();
			this.showFolder(url, path);
			this.events.onNavigate(url, !options.quiet);
			this.emitHistoryState();
			return;
		}

		if (this.settings.blockExternalInternet && isExternalUrl(url)) {
			leaveCurrent(true);
			this.engine?.stop();
			this.virtual = true;
			this.currentUrl = url;
			this.showError(url, "Blocked", "“Block external internet” is on in the plugin settings.", false);
			this.emitHistoryState();
			return;
		}

		let target = url;
		if (path !== null && kind === "file" && this.isMarkdown(url)) {
			const generated = this.renderMarkdown(path);
			if (generated) {
				target = generated;
				this.documents.set(generated, url);
			}
		}

		leaveCurrent(false);
		this.currentUrl = url;
		this.virtual = false;
		this.removeOverlay();
		this.events.onLoadingChange(true);

		const partition = getPartition(this.settings);
		void applySessionPolicy(partition, this.settings).then((ok) => {
			if (id !== this.loadId || this.destroyed) return;
			if (!ok && zone === "web") {
				this.showError(url, "Blocked", "External traffic could not be blocked here, so web pages stay closed.", false);
				return;
			}
			const engine = this.ensureEngine(zone, partition);
			if (options.quiet) this.beginQuiet();
			else this.quiet = false;
			engine.loadUrl(target);
			this.updateWatcher();
		});
	}

	private ensureEngine(zone: Zone, partition: string): BrowserEngine {
		const key = this.buildEngineKey(zone);
		if (this.engine && this.engineKey === key) {
			this.engineZone = zone;
			return this.engine;
		}
		this.dropEngine();

		const compat = detectCompatibility();
		let engine: BrowserEngine;
		const events = this.engineEvents(() => this.engine === engine);
		if (compat.webviewAvailable) {
			engine = new WebviewEngine(
				{
					partition,
					webPreferences: buildWebPreferences(this.settings, zone === "local"),
					userAgent: getUserAgent(),
				},
				events,
			);
		} else {
			engine = new IframeFallbackEngine(!this.settings.sandboxMode, events);
		}
		engine.mount(this.stage);
		engine.setZoom(this.zoom);
		this.engine = engine;
		this.engineZone = zone;
		this.engineKey = key;
		this.events.onEngineChange(engine.type);
		return engine;
	}

	private buildEngineKey(zone: Zone): string {
		return [
			zone,
			getPartition(this.settings),
			buildWebPreferences(this.settings, zone === "local"),
			String(this.settings.blockExternalInternet),
		].join("|");
	}

	private dropEngine(): void {
		const engine = this.engine;
		this.engine = null;
		this.engineZone = null;
		this.engineKey = "";
		this.documents.clear();
		engine?.destroy();
	}

	private engineEvents(isCurrent: () => boolean): EngineEvents {
		const guard =
			<Args extends unknown[]>(handler: (...args: Args) => void) =>
			(...args: Args): void => {
				if (isCurrent() && !this.destroyed) handler(...args);
			};

		return {
			onLoadStart: guard(() => {
				if (!this.virtual) this.events.onLoadingChange(true);
			}),
			onLoadStop: guard(() => {
				this.events.onLoadingChange(false);
				this.emitHistoryState();
			}),
			onNavigate: guard((rawUrl: string, inPage: boolean) => {
				if (this.virtual || !rawUrl || rawUrl === "about:blank" || rawUrl.startsWith("chrome-error:")) return;
				const url = this.documents.get(rawUrl) ?? rawUrl;
				if (!/^(https?|file):/i.test(url)) return;
				const record = inPage ? Date.now() - this.lastQuietLoad > 1500 : !this.quiet;
				if (!inPage) {
					this.quiet = false;
					this.removeOverlay();
					// The new page reports its own icon, if it has one.
					if (url.split("#")[0] !== this.iconUrl) this.events.onFaviconChange("");
					this.iconUrl = url.split("#")[0];
				}
				if (record) this.crossForward = [];
				this.currentUrl = url;
				this.updateWatcher();
				this.events.onNavigate(url, record);
				this.emitHistoryState();
			}),
			onNavigationStart: guard((url: string) => {
				this.removeOverlay();
				if (!/^https?:/i.test(url)) return;
				// Leaving a local page for a website: hand over to the engine with web security on.
				const blocked = this.settings.blockExternalInternet && isExternalUrl(url);
				if (this.engineZone === "local" || blocked) {
					this.engine?.stop();
					this.loadUrl(url);
				}
			}),
			onBlockedFileNavigation: guard((url: string) => this.openFromPage(url, false)),
			onTitleChange: guard((title: string) => {
				if (this.virtual || this.overlay) return;
				this.title = title;
				this.events.onTitleChange(title);
			}),
			onFaviconChange: guard((favicon: string) => this.events.onFaviconChange(favicon)),
			onConsoleMessage: guard((message: ConsoleMessage) => this.events.onConsoleMessage(message)),
			onGuestMessage: guard((message: GuestMessage) => {
				if (message.type === "shortcut") this.events.onShortcut(message.name);
				else this.openFromPage(message.url, message.newTab);
			}),
			onFindResult: guard((active: number, total: number) => this.events.onFindResult(active, total)),
			onLoadFailed: guard((url: string, description: string) => {
				if (this.virtual) return;
				const logical = this.documents.get(url) ?? (url || this.currentUrl);
				this.currentUrl = logical;
				this.quiet = false;
				this.showError(logical, "This page could not be loaded", description, true);
			}),
			onCrashed: guard(() => {
				this.dropEngine();
				this.showError(this.currentUrl, "This page crashed", "Reload to start it again.", true);
			}),
		};
	}

	/** Follow a link requested by page content. Websites may not open local files. */
	private openFromPage(url: string, newTab: boolean): void {
		if (/^file:/i.test(url) && this.engineZone !== "local") return;
		if (/^(mailto|tel):/i.test(url)) {
			this.events.onOpenExternally(url);
			return;
		}
		if (newTab) this.events.onOpenInNewTab(url);
		else this.loadUrl(url);
	}

	private beginQuiet(): void {
		this.quiet = true;
		this.lastQuietLoad = Date.now();
	}

	private emitHistoryState(): void {
		this.events.onHistoryStateChange(this.canGoBack(), this.canGoForward());
	}

	private updateWatcher(): void {
		if (this.settings.watchFileChanges && this.settings.autoRefresh && !this.virtual && this.currentUrl) {
			this.watcher.watch(this.currentUrl);
		} else {
			this.watcher.stop();
		}
	}

	private isMarkdown(url: string): boolean {
		return /\.(md|markdown)$/i.test(fileUrlToPath(url) ?? "");
	}

	private renderMarkdown(path: string): string | null {
		const fs = getFs();
		const pathMod = getPath();
		if (!fs || !pathMod) return null;
		try {
			const directory = pathMod.dirname(path);
			const name = path.slice(directory.length).replace(/^[\\/]+/, "");
			const html = markdownToHtml(fs.readFileSync(path, "utf-8"), name, directory);
			return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
		} catch {
			return null;
		}
	}

	private createOverlay(cls: string): HTMLElement {
		this.removeOverlay();
		this.overlay = this.stage.createDiv({ cls: `local-html-browser-overlay ${cls}` });
		return this.overlay;
	}

	private removeOverlay(): void {
		this.overlay?.remove();
		this.overlay = null;
	}

	private showFolder(url: string, path: string): void {
		this.currentUrl = url;
		this.virtual = true;
		this.watcher.stop();
		const el = this.createOverlay("local-html-browser-folder");
		el.createEl("h2", { text: path });
		const list = el.createDiv({ cls: "local-html-browser-folder-list" });

		const addRow = (icon: string, name: string, target: string): void => {
			const row = list.createEl("button", { cls: "local-html-browser-folder-item" });
			setIcon(row.createSpan(), icon);
			row.createSpan({ text: name });
			row.addEventListener("click", () => this.loadUrl(target));
			row.addEventListener("auxclick", (event) => {
				if (event.button === 1) this.events.onOpenInNewTab(target);
			});
		};

		const pathMod = getPath();
		const parent = pathMod?.dirname(path);
		if (parent && parent !== path) addRow("corner-left-up", "Parent folder", pathToFileUrl(parent));

		try {
			const entries = (getFs()?.readdirSync(path) ?? []).map((name) => {
				const full = pathMod?.join(path, name) ?? `${path}/${name}`;
				return { name, full, directory: pathKind(full) === "directory" };
			});
			entries.sort((a, b) =>
				a.directory === b.directory
					? a.name.localeCompare(b.name, undefined, { numeric: true })
					: a.directory ? -1 : 1,
			);
			for (const entry of entries) {
				addRow(entry.directory ? "folder" : "file", entry.name, pathToFileUrl(entry.full));
			}
			if (entries.length === 0) list.createDiv({ text: "This folder is empty." });
		} catch (error) {
			list.createDiv({ text: `Could not read this folder: ${error instanceof Error ? error.message : String(error)}` });
		}

		this.title = path.split(/[\\/]/).filter(Boolean).pop() ?? path;
		this.events.onTitleChange(this.title);
		this.events.onLoadingChange(false);
	}

	private showError(url: string, heading: string, detail: string, retry: boolean): void {
		this.title = url.split(/[?#]/)[0].split("/").filter(Boolean).pop() ?? heading;
		this.events.onTitleChange(this.title);
		this.events.onFaviconChange("");
		this.iconUrl = "";
		const el = this.createOverlay("local-html-browser-error-page");
		setIcon(el.createDiv({ cls: "local-html-browser-error-icon" }), "alert-triangle");
		el.createEl("h2", { text: heading });
		el.createEl("p", { text: detail });
		if (url) el.createEl("code", { text: url });
		const actions = el.createDiv({ cls: "local-html-browser-error-actions" });
		if (retry) {
			const button = actions.createEl("button", { cls: "mod-cta", text: "Try again" });
			button.addEventListener("click", () => this.reload());
		}
		if (/^(https?|file):/i.test(url)) {
			const button = actions.createEl("button", { text: "Open in default browser" });
			button.addEventListener("click", () => this.events.onOpenExternally(url));
		}
		this.events.onLoadingChange(false);
		this.emitHistoryState();
	}
}

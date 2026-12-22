import { Platform } from "obsidian";
import { Logger } from "../utils/logger";
import { generateId } from "../utils/paths";
import type { BrowserEngine, EngineEvents } from "./engine";
import { buildGuestScript, parseGuestMessage } from "./guest-script";

const log = new Logger("webview");

/** How long Obsidian gets to commit a file:// navigation before it counts as blocked. */
const BLOCKED_NAVIGATION_MS = 150;

interface WebviewElement extends HTMLElement {
	src: string;
	canGoBack(): boolean;
	canGoForward(): boolean;
	goBack(): void;
	goForward(): void;
	reload(): void;
	reloadIgnoringCache(): void;
	clearHistory(): void;
	stop(): void;
	openDevTools(): void;
	closeDevTools(): void;
	isDevToolsOpened(): boolean;
	executeJavaScript(code: string): Promise<unknown>;
	findInPage(text: string, options: { forward: boolean; findNext: boolean }): number;
	stopFindInPage(action: "clearSelection"): void;
	setZoomFactor(factor: number): void;
	print(): Promise<void>;
	capturePage(): Promise<{ toPNG(): Uint8Array }>;
}

export interface WebviewOptions {
	partition: string;
	webPreferences: string;
	userAgent: string;
}

/** Chromium engine built on Electron's <webview>. */
export class WebviewEngine implements BrowserEngine {
	readonly type = "webview";
	private webview: WebviewElement | null = null;
	private readonly token = `local-html-browser:${generateId()}:`;
	private ready = false;
	private hostNavigation = false;
	private clearOnCommit = false;
	private blockedTimer: number | null = null;
	private zoom = 1;

	constructor(private options: WebviewOptions, private events: EngineEvents) {}

	mount(container: HTMLElement): void {
		// Create it in the window that will show it. A webview made in another window (such as
		// Obsidian's settings window) crashes the whole app when that window closes.
		const webview = container.createEl("webview" as "div", { cls: "local-html-browser-webview" }) as HTMLElement as WebviewElement;
		webview.setAttribute("allowpopups", "");
		webview.setAttribute("partition", this.options.partition);
		webview.setAttribute("webpreferences", this.options.webPreferences);
		webview.setAttribute("useragent", this.options.userAgent);
		this.attachListeners(webview);
		this.webview = webview;
	}

	loadUrl(url: string): void {
		if (!this.webview) return;
		this.clearBlockedTimer();
		this.hostNavigation = true;
		this.webview.src = url;
	}

	clearHistoryOnNextLoad(): void {
		this.clearOnCommit = true;
	}

	goBack(): void {
		this.hostNavigation = true;
		this.call((view) => view.goBack());
	}

	goForward(): void {
		this.hostNavigation = true;
		this.call((view) => view.goForward());
	}

	reload(ignoreCache: boolean): void {
		this.hostNavigation = true;
		this.call((view) => (ignoreCache ? view.reloadIgnoringCache() : view.reload()));
	}

	stop(): void {
		this.clearBlockedTimer();
		this.call((view) => view.stop());
	}

	canGoBack(): boolean {
		return this.call((view) => view.canGoBack()) ?? false;
	}

	canGoForward(): boolean {
		return this.call((view) => view.canGoForward()) ?? false;
	}

	toggleDevTools(): boolean {
		return (
			this.call((view) => {
				if (view.isDevToolsOpened()) view.closeDevTools();
				else view.openDevTools();
				return true;
			}) ?? false
		);
	}

	find(text: string, forward: boolean, next: boolean): void {
		// Electron names this backwards: findNext true starts a new search session.
		this.call((view) => view.findInPage(text, { forward, findNext: !next }));
	}

	stopFind(): void {
		this.call((view) => view.stopFindInPage("clearSelection"));
	}

	setZoom(factor: number): void {
		this.zoom = factor;
		this.call((view) => view.setZoomFactor(factor));
	}

	print(): void {
		void this.call((view) => view.print())?.catch((error: unknown) => log.warn("Print failed:", error));
	}

	async capture(): Promise<ArrayBuffer | null> {
		const image = await this.call((view) => view.capturePage());
		if (!image) return null;
		return new Uint8Array(image.toPNG()).buffer;
	}

	focus(): void {
		this.webview?.focus();
	}

	destroy(): void {
		this.clearBlockedTimer();
		const webview = this.webview;
		this.webview = null;
		this.ready = false;
		webview?.remove();
	}

	/** Webview methods throw until the guest page is ready. */
	private call<T>(action: (view: WebviewElement) => T): T | undefined {
		if (!this.webview || !this.ready) return undefined;
		try {
			return action(this.webview);
		} catch (error) {
			log.warn("Webview call failed:", error);
			return undefined;
		}
	}

	private clearBlockedTimer(): void {
		if (this.blockedTimer !== null) window.clearTimeout(this.blockedTimer);
		this.blockedTimer = null;
	}

	private attachListeners(webview: WebviewElement): void {
		const on = (name: string, handler: (event: Event) => void): void => {
			webview.addEventListener(name, (event) => {
				// Events can still arrive after the engine was replaced.
				if (this.webview === webview) handler(event);
			});
		};

		on("dom-ready", () => {
			this.ready = true;
			// Chromium remembers zoom per site, so set it even when it is 100%.
			this.setZoom(this.zoom);
			void this.call((view) => view.executeJavaScript(buildGuestScript(this.token, Platform.isMacOS)))?.catch(
				() => undefined,
			);
		});

		on("did-start-loading", () => this.events.onLoadStart());
		on("did-stop-loading", () => this.events.onLoadStop());

		on("did-start-navigation", (event) => {
			if (!readBoolean(event, "isMainFrame") || readBoolean(event, "isInPlace")) return;
			this.clearBlockedTimer();
			if (this.hostNavigation) {
				this.hostNavigation = false;
				return;
			}
			const url = readString(event, "url") ?? "";
			if (/^file:/i.test(url)) {
				this.blockedTimer = window.setTimeout(() => {
					this.blockedTimer = null;
					this.events.onBlockedFileNavigation(url);
				}, BLOCKED_NAVIGATION_MS);
				return;
			}
			this.events.onNavigationStart(url);
		});

		on("did-navigate", (event) => {
			this.clearBlockedTimer();
			this.hostNavigation = false;
			if (this.clearOnCommit) {
				this.clearOnCommit = false;
				this.ready = true;
				this.call((view) => view.clearHistory());
			}
			this.events.onNavigate(readString(event, "url") ?? "", false);
		});

		on("did-navigate-in-page", (event) => {
			if (readBoolean(event, "isMainFrame")) this.events.onNavigate(readString(event, "url") ?? "", true);
		});

		on("page-title-updated", (event) => this.events.onTitleChange(readString(event, "title") ?? ""));

		on("page-favicon-updated", (event) => {
			const favicons = read(event, "favicons");
			const first: unknown = Array.isArray(favicons) ? favicons[0] : undefined;
			if (typeof first === "string") this.events.onFaviconChange(first);
		});

		on("found-in-page", (event) => {
			const result = read(event, "result");
			if (typeof result !== "object" || result === null) return;
			const { activeMatchOrdinal, matches } = result as Record<string, unknown>;
			this.events.onFindResult(Number(activeMatchOrdinal) || 0, Number(matches) || 0);
		});

		on("console-message", (event) => {
			const message = readString(event, "message") ?? "";
			if (message.startsWith(this.token)) {
				const parsed = parseGuestMessage(message, this.token);
				if (parsed) this.events.onGuestMessage(parsed);
				return;
			}
			const levels = ["debug", "info", "warn", "error"] as const;
			this.events.onConsoleMessage({
				level: levels[Number(read(event, "level"))] ?? "log",
				message,
				source: readString(event, "sourceId") ?? "",
				line: Number(read(event, "line")) || 0,
				timestamp: Date.now(),
			});
		});

		on("did-fail-load", (event) => {
			// -3 is ERR_ABORTED: the load was replaced by another one or became a download.
			if (read(event, "errorCode") === -3 || !readBoolean(event, "isMainFrame")) return;
			this.hostNavigation = false;
			this.events.onLoadFailed(
				readString(event, "validatedURL") ?? "",
				readString(event, "errorDescription") || "unknown error",
			);
		});

		on("render-process-gone", () => {
			this.ready = false;
			this.events.onCrashed();
		});
	}
}

function read(event: Event, key: string): unknown {
	return (event as unknown as Record<string, unknown>)[key];
}

function readString(event: Event, key: string): string | undefined {
	const value = read(event, key);
	return typeof value === "string" ? value : undefined;
}

function readBoolean(event: Event, key: string): boolean {
	return read(event, key) === true;
}

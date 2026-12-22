import type { ConsoleMessage } from "../types";
import type { GuestMessage } from "./guest-script";

/** What a rendering engine reports to the BrowserManager. */
export interface EngineEvents {
	onLoadStart(): void;
	onLoadStop(): void;
	/** The main frame committed a new URL. `inPage` is true for hash and pushState changes. */
	onNavigate(url: string, inPage: boolean): void;
	/** The page tried to open a file:// link that Obsidian refuses to follow. */
	onBlockedFileNavigation(url: string): void;
	/** A main-frame navigation the page (not the plugin) started. */
	onNavigationStart(url: string): void;
	onTitleChange(title: string): void;
	onFaviconChange(favicon: string): void;
	onConsoleMessage(message: ConsoleMessage): void;
	onGuestMessage(message: GuestMessage): void;
	onFindResult(active: number, total: number): void;
	onLoadFailed(url: string, description: string): void;
	onCrashed(): void;
}

export interface BrowserEngine {
	readonly type: "webview" | "iframe-blob";
	mount(container: HTMLElement): void;
	loadUrl(url: string): void;
	/** Forget earlier entries as soon as the next page commits. */
	clearHistoryOnNextLoad(): void;
	goBack(): void;
	goForward(): void;
	reload(ignoreCache: boolean): void;
	stop(): void;
	canGoBack(): boolean;
	canGoForward(): boolean;
	toggleDevTools(): boolean;
	find(text: string, forward: boolean, next: boolean): void;
	stopFind(): void;
	setZoom(factor: number): void;
	print(): void;
	capture(): Promise<ArrayBuffer | null>;
	focus(): void;
	destroy(): void;
}

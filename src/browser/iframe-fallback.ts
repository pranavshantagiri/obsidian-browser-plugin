import { Notice } from "obsidian";
import type { BrowserEngine, EngineEvents } from "./engine";

/**
 * Basic fallback used only when Obsidian does not provide <webview>.
 * Many sites refuse to be framed, and find, zoom, DevTools and screenshots are unavailable.
 */
export class IframeFallbackEngine implements BrowserEngine {
	readonly type = "iframe-blob";
	private iframe: HTMLIFrameElement | null = null;
	private history: string[] = [];
	private index = -1;
	private clearOnLoad = false;

	constructor(private allowModals: boolean, private events: EngineEvents) {}

	mount(container: HTMLElement): void {
		const iframe = container.createEl("iframe", { cls: "local-html-browser-iframe" });
		const sandbox = ["allow-scripts", "allow-same-origin", "allow-forms", "allow-popups", "allow-downloads"];
		if (this.allowModals) sandbox.push("allow-modals");
		iframe.setAttribute("sandbox", sandbox.join(" "));
		iframe.addEventListener("load", () => {
			if (this.iframe !== iframe || this.index < 0) return;
			this.events.onLoadStop();
			try {
				const title = iframe.contentDocument?.title;
				if (title) this.events.onTitleChange(title);
			} catch {
				// Cross-origin page.
			}
		});
		this.iframe = iframe;
	}

	loadUrl(url: string): void {
		this.history = this.clearOnLoad ? [url] : [...this.history.slice(0, this.index + 1), url];
		this.clearOnLoad = false;
		this.index = this.history.length - 1;
		this.show();
	}

	clearHistoryOnNextLoad(): void {
		this.clearOnLoad = true;
	}

	goBack(): void {
		if (!this.canGoBack()) return;
		this.index--;
		this.show();
	}

	goForward(): void {
		if (!this.canGoForward()) return;
		this.index++;
		this.show();
	}

	reload(): void {
		this.show();
	}

	stop(): void {
		this.events.onLoadStop();
	}

	canGoBack(): boolean {
		return this.index > 0;
	}

	canGoForward(): boolean {
		return this.index < this.history.length - 1;
	}

	toggleDevTools(): boolean {
		return false;
	}

	find(): void {
		new Notice("Find in page needs webview mode.");
	}

	stopFind(): void {}

	setZoom(): void {}

	print(): void {
		new Notice("Printing needs webview mode.");
	}

	capture(): Promise<ArrayBuffer | null> {
		return Promise.resolve(null);
	}

	focus(): void {
		this.iframe?.focus();
	}

	destroy(): void {
		const iframe = this.iframe;
		this.iframe = null;
		iframe?.remove();
	}

	private show(): void {
		const url = this.history[this.index];
		if (!url || !this.iframe) return;
		this.events.onLoadStart();
		this.iframe.src = url;
		this.events.onNavigate(url, false);
	}
}

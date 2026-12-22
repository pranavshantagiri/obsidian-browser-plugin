import { setIcon } from "obsidian";
import { AddressSuggest, type Suggestion } from "./address-suggest";

export interface ToolbarCallbacks {
	onBack: () => void;
	onForward: () => void;
	onReload: (ignoreCache: boolean) => void;
	onStop: () => void;
	onHome: () => void;
	onNavigate: (input: string) => void;
	onToggleBookmark: () => void;
	onToggleHistory: () => void;
	onMenu: (event: MouseEvent) => void;
	getSuggestions: (query: string) => Suggestion[];
}

/** Navigation buttons, address bar and overflow menu. */
export class Toolbar {
	readonly el: HTMLElement;
	private urlInput: HTMLInputElement;
	private backBtn: HTMLButtonElement;
	private forwardBtn: HTMLButtonElement;
	private reloadBtn: HTMLButtonElement;
	private bookmarkBtn: HTMLButtonElement;
	private loading = false;
	private url = "";

	constructor(parent: HTMLElement, callbacks: ToolbarCallbacks) {
		this.el = parent.createDiv({ cls: "local-html-browser-toolbar" });

		const nav = this.el.createDiv({ cls: "local-html-browser-nav-group" });
		this.backBtn = this.addButton(nav, "arrow-left", "Back", callbacks.onBack);
		this.forwardBtn = this.addButton(nav, "arrow-right", "Forward", callbacks.onForward);
		this.reloadBtn = this.addButton(nav, "rotate-cw", "Reload", (event) => {
			if (this.loading) callbacks.onStop();
			else callbacks.onReload(event.shiftKey);
		});
		this.addButton(nav, "home", "Home", callbacks.onHome);
		this.backBtn.disabled = true;
		this.forwardBtn.disabled = true;

		const urlBar = this.el.createDiv({ cls: "local-html-browser-url-bar" });
		urlBar.createDiv({ cls: "local-html-browser-loading-indicator" });
		this.urlInput = urlBar.createEl("input", {
			type: "text",
			cls: "local-html-browser-url-input",
			attr: { placeholder: "Search, or enter a path or address", spellcheck: "false", "aria-label": "Address" },
		});
		const suggest = new AddressSuggest(urlBar, this.urlInput, callbacks.getSuggestions, (value) => {
			this.urlInput.blur();
			callbacks.onNavigate(value);
		});
		this.urlInput.addEventListener("focus", () => this.urlInput.select());
		this.urlInput.addEventListener("keydown", (event) => {
			if (event.isComposing || suggest.handleKey(event)) return;
			if (event.key === "Enter") {
				const value = this.urlInput.value;
				suggest.close();
				this.urlInput.blur();
				callbacks.onNavigate(value);
			} else if (event.key === "Escape") {
				this.urlInput.value = this.url;
				this.urlInput.blur();
			}
		});

		const actions = this.el.createDiv({ cls: "local-html-browser-action-group" });
		this.bookmarkBtn = this.addButton(actions, "star", "Bookmark this page", callbacks.onToggleBookmark);
		this.addButton(actions, "history", "History", callbacks.onToggleHistory);
		this.addButton(actions, "more-vertical", "More", callbacks.onMenu);
	}

	setUrl(url: string): void {
		this.url = url;
		// Do not overwrite what the user is typing.
		if (this.urlInput.ownerDocument.activeElement !== this.urlInput) this.urlInput.value = url;
	}

	focusAddress(): void {
		this.urlInput.focus();
	}

	setLoading(loading: boolean): void {
		if (loading === this.loading) return;
		this.loading = loading;
		this.el.toggleClass("is-loading", loading);
		setIcon(this.reloadBtn, loading ? "x" : "rotate-cw");
		this.reloadBtn.setAttribute("aria-label", loading ? "Stop" : "Reload");
	}

	setBookmarked(bookmarked: boolean): void {
		this.bookmarkBtn.toggleClass("is-active", bookmarked);
	}

	setNavState(canBack: boolean, canForward: boolean): void {
		this.backBtn.disabled = !canBack;
		this.forwardBtn.disabled = !canForward;
	}

	private addButton(
		parent: HTMLElement,
		icon: string,
		label: string,
		onClick: (event: MouseEvent) => void,
	): HTMLButtonElement {
		const button = parent.createEl("button", { cls: "local-html-browser-btn", attr: { "aria-label": label } });
		setIcon(button, icon);
		button.addEventListener("click", onClick);
		return button;
	}
}

import { setIcon } from "obsidian";
import type { Bookmark } from "../types";

/** Slide-down list of bookmarks. Shares its styling with the history panel. */
export class BookmarksPanel {
	private el: HTMLElement;
	private list: HTMLElement;
	private search: HTMLInputElement;

	constructor(
		parent: HTMLElement,
		private getBookmarks: () => Bookmark[],
		private callbacks: { onOpen: (url: string) => void; onRemove: (id: string) => void },
	) {
		this.el = parent.createDiv({ cls: "local-html-browser-history-panel local-html-browser-bookmarks-panel" });
		const header = this.el.createDiv({ cls: "local-html-browser-history-header" });
		header.createSpan({ cls: "local-html-browser-history-title", text: "Bookmarks" });
		const close = header.createEl("button", { cls: "local-html-browser-btn", attr: { "aria-label": "Close" } });
		setIcon(close, "x");
		close.addEventListener("click", () => this.hide());
		this.search = this.el.createEl("input", {
			type: "search",
			cls: "local-html-browser-history-search",
			attr: { placeholder: "Search bookmarks..." },
		});
		this.search.addEventListener("input", () => this.render());
		this.list = this.el.createDiv({ cls: "local-html-browser-history-list" });
	}

	toggle(): void {
		if (this.el.hasClass("is-visible")) {
			this.hide();
			return;
		}
		this.el.addClass("is-visible");
		this.render();
		this.search.focus();
	}

	hide(): void {
		this.el.removeClass("is-visible");
	}

	private render(): void {
		this.list.empty();
		const query = this.search.value.trim().toLowerCase();
		const items = this.getBookmarks().filter((b) => `${b.title} ${b.url}`.toLowerCase().includes(query));
		if (items.length === 0) {
			this.list.createDiv({
				cls: "local-html-browser-history-empty",
				text: query ? "No matching bookmarks." : "No bookmarks yet. Use the star in the toolbar.",
			});
		}
		for (const bookmark of items) {
			const row = this.list.createDiv({ cls: "local-html-browser-history-item" });
			const main = row.createDiv({ cls: "local-html-browser-history-item-main" });
			main.createDiv({ cls: "local-html-browser-history-item-title", text: bookmark.title });
			main.createDiv({ cls: "local-html-browser-history-item-url", text: bookmark.url });
			main.addEventListener("click", () => {
				this.hide();
				this.callbacks.onOpen(bookmark.url);
			});
			const remove = row.createEl("button", {
				cls: "local-html-browser-btn",
				attr: { "aria-label": "Remove bookmark" },
			});
			setIcon(remove, "x");
			remove.addEventListener("click", () => {
				this.callbacks.onRemove(bookmark.id);
				this.render();
			});
		}
	}
}

import { setIcon } from "obsidian";
import type { Bookmark, HistoryEntry } from "../types";

export interface StartPageOptions {
	bookmarks: Bookmark[];
	history: HistoryEntry[];
	onOpen: (url: string) => void;
	onOpenFile: () => void;
	onOpenFolder: () => void;
}

/** New tab page: open buttons, bookmarks and recent pages. */
export function renderStartPage(el: HTMLElement, options: StartPageOptions): void {
	const actions = el.createDiv({ cls: "local-html-browser-start-actions" });
	const addAction = (icon: string, text: string, onClick: () => void): void => {
		const button = actions.createEl("button");
		setIcon(button.createSpan(), icon);
		button.createSpan({ text });
		button.addEventListener("click", onClick);
	};
	addAction("file", "Open file", options.onOpenFile);
	addAction("folder", "Open folder", options.onOpenFolder);

	const addSection = (heading: string, icon: string, items: Array<{ url: string; title: string }>): void => {
		if (items.length === 0) return;
		el.createEl("h3", { text: heading });
		const list = el.createDiv({ cls: "local-html-browser-start-list" });
		for (const item of items) {
			const row = list.createEl("button", { cls: "local-html-browser-start-item", attr: { "aria-label": item.url } });
			setIcon(row.createSpan(), icon);
			row.createSpan({ cls: "local-html-browser-start-title", text: item.title || item.url });
			row.addEventListener("click", () => options.onOpen(item.url));
		}
	};

	addSection("Bookmarks", "star", options.bookmarks.slice(0, 24));
	const recent = [...new Map([...options.history].reverse().map((entry) => [entry.url, entry])).values()];
	recent.sort((a, b) => b.visitedAt - a.visitedAt);
	addSection("Recent", "history", recent.slice(0, 12));

	if (options.bookmarks.length === 0 && recent.length === 0) {
		el.createEl("p", { text: "Open a local HTML file or folder, or type an address above." });
	}
}

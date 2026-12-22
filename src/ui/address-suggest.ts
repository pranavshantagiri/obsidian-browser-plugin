import { setIcon } from "obsidian";
import type { Bookmark, HistoryEntry } from "../types";

export interface Suggestion {
	url: string;
	title: string;
	icon: "star" | "history";
}

/** Rank bookmarks and history for an address bar query. Every typed word must match. */
export function rankSuggestions(query: string, bookmarks: Bookmark[], history: HistoryEntry[], limit = 8): Suggestion[] {
	const words = query.toLowerCase().split(/\s+/).filter(Boolean);
	if (words.length === 0) return [];

	const found = new Map<string, Suggestion & { score: number }>();
	const add = (url: string, title: string, icon: Suggestion["icon"], base: number): void => {
		const haystack = `${title} ${url}`.toLowerCase();
		if (!words.every((word) => haystack.includes(word))) return;
		const existing = found.get(url);
		if (existing) {
			existing.score += 1;
			return;
		}
		const host = url.toLowerCase().replace(/^[a-z]+:\/+(www\.)?/, "");
		const starts = host.startsWith(words[0]) || title.toLowerCase().startsWith(words[0]);
		found.set(url, { url, title: title || url, icon, score: base + (starts ? 10 : 0) });
	};
	for (const bookmark of bookmarks) add(bookmark.url, bookmark.title, "star", 5);
	for (const entry of history) add(entry.url, entry.title, "history", 0);

	return [...found.values()]
		.sort((a, b) => b.score - a.score)
		.slice(0, limit)
		.map(({ url, title, icon }) => ({ url, title, icon }));
}

/** Address bar dropdown. Nothing is preselected, so Enter always uses what was typed. */
export class AddressSuggest {
	private el: HTMLElement;
	private items: Suggestion[] = [];
	private selected = -1;

	constructor(
		parent: HTMLElement,
		private input: HTMLInputElement,
		private getSuggestions: (query: string) => Suggestion[],
		private onChoose: (url: string) => void,
	) {
		this.el = parent.createDiv({ cls: "local-html-browser-suggestions" });
		input.addEventListener("input", () => {
			this.items = this.getSuggestions(input.value.trim());
			this.selected = -1;
			this.render();
		});
		input.addEventListener("blur", () => this.close());
	}

	close(): void {
		this.items = [];
		this.selected = -1;
		this.render();
	}

	/** Returns true when the key was used by the dropdown. */
	handleKey(event: KeyboardEvent): boolean {
		if (this.items.length === 0) return false;
		if (event.key === "ArrowDown" || event.key === "ArrowUp") {
			const count = this.items.length + 1;
			const step = event.key === "ArrowDown" ? 1 : -1;
			this.selected = ((this.selected + 1 + step + count) % count) - 1;
			event.preventDefault();
			this.render();
			return true;
		}
		if (event.key === "Enter" && this.selected >= 0) {
			const { url } = this.items[this.selected];
			this.close();
			this.onChoose(url);
			return true;
		}
		if (event.key === "Escape") {
			this.close();
			return true;
		}
		return false;
	}

	private render(): void {
		this.el.empty();
		this.el.toggleClass("is-visible", this.items.length > 0);
		this.items.forEach((item, index) => {
			const row = this.el.createDiv({ cls: "local-html-browser-suggestion" });
			row.toggleClass("is-selected", index === this.selected);
			setIcon(row.createSpan(), item.icon);
			row.createSpan({ cls: "local-html-browser-suggestion-title", text: item.title });
			row.createSpan({ cls: "local-html-browser-suggestion-url", text: item.url });
			// mousedown fires before the input loses focus and closes the list.
			row.addEventListener("mousedown", (event) => {
				event.preventDefault();
				this.close();
				this.onChoose(item.url);
			});
		});
	}
}

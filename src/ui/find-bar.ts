import { setIcon } from "obsidian";
import type { BrowserManager } from "../browser/browser-manager";

/** Find in page. */
export class FindBar {
	private el: HTMLElement;
	private input: HTMLInputElement;
	private count: HTMLElement;
	private searched = "";

	constructor(parent: HTMLElement, private getManager: () => BrowserManager | null) {
		this.el = parent.createDiv({ cls: "local-html-browser-find" });
		this.input = this.el.createEl("input", { type: "text", attr: { placeholder: "Find in page" } });
		this.count = this.el.createSpan({ cls: "local-html-browser-find-count" });
		this.addButton("chevron-up", "Previous match", () => this.search(false));
		this.addButton("chevron-down", "Next match", () => this.search(true));
		this.addButton("x", "Close", () => this.close());

		this.input.addEventListener("input", () => this.search(true));
		this.input.addEventListener("keydown", (event) => {
			if (event.key === "Enter") {
				event.preventDefault();
				this.search(!event.shiftKey);
			} else if (event.key === "Escape") {
				event.preventDefault();
				event.stopPropagation();
				this.close();
			}
		});
	}

	open(): void {
		this.el.addClass("is-visible");
		this.input.focus();
		this.input.select();
		if (this.input.value) {
			this.searched = "";
			this.search(true);
		}
	}

	close(): void {
		if (!this.el.hasClass("is-visible")) return;
		this.el.removeClass("is-visible");
		this.searched = "";
		this.count.setText("");
		this.getManager()?.stopFind();
		this.getManager()?.focus();
	}

	setResult(active: number, total: number): void {
		this.count.setText(this.input.value ? `${active}/${total}` : "");
	}

	private search(forward: boolean): void {
		const text = this.input.value;
		this.getManager()?.find(text, forward, text === this.searched);
		this.searched = text;
	}

	private addButton(icon: string, label: string, onClick: () => void): void {
		const button = this.el.createEl("button", { cls: "local-html-browser-btn", attr: { "aria-label": label } });
		setIcon(button, icon);
		button.addEventListener("click", onClick);
	}
}

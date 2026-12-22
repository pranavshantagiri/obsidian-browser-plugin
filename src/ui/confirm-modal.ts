import { Modal, Setting, type App } from "obsidian";

interface ConfirmOptions {
	title: string;
	text: string;
	confirm: string;
	cancel: string;
}

class ConfirmModal extends Modal {
	private accepted = false;

	constructor(app: App, private options: ConfirmOptions, private done: (accepted: boolean) => void) {
		super(app);
	}

	onOpen(): void {
		this.setTitle(this.options.title);
		this.contentEl.createEl("p", { text: this.options.text });
		new Setting(this.contentEl)
			.addButton((button) => button.setButtonText(this.options.cancel).onClick(() => this.close()))
			.addButton((button) =>
				button.setButtonText(this.options.confirm).setCta().onClick(() => {
					this.accepted = true;
					this.close();
				}),
			);
	}

	onClose(): void {
		this.contentEl.empty();
		this.done(this.accepted);
	}
}

/** Ask a yes or no question. Closing the dialog counts as no. */
export function confirmDialog(app: App, options: ConfirmOptions): Promise<boolean> {
	return new Promise((resolve) => new ConfirmModal(app, options, resolve).open());
}

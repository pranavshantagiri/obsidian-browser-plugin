import { ItemView, Notice, Scope, TFile, WorkspaceLeaf, setIcon, type ViewStateResult } from "obsidian";
import type LocalHtmlBrowserPlugin from "../main";
import { WEB_PAGE_VIEW_TYPE, parseWebPageState } from "../types";
import { BrowserManager } from "../browser/browser-manager";
import type { ShortcutName } from "../browser/guest-script";
import { DevToolsManager } from "../devtools/devtools-manager";
import { parsePageNote } from "../page-notes/page-notes";
import { getViewContentContainer } from "../utils/dom";
import { FindBar } from "./find-bar";
import { registerShortcuts } from "./shortcuts";

/** A single web page as its own Obsidian tab, without the browser toolbar. */
export class WebPageView extends ItemView {
	private manager: BrowserManager | null = null;
	private findBar: FindBar | null = null;
	private pageTitleEl: HTMLElement | null = null;
	private backBtn: HTMLButtonElement | null = null;
	private devTools: DevToolsManager;
	private currentUrl = "";
	private currentTitle = "";
	private sourcePath = "";

	constructor(leaf: WorkspaceLeaf, private plugin: LocalHtmlBrowserPlugin) {
		super(leaf);
		this.devTools = new DevToolsManager(() => plugin.settings.forwardConsoleLogs);
		this.scope = new Scope(this.app.scope);
		registerShortcuts(this.scope, (name) => this.handleShortcut(name));
	}

	getViewType(): string {
		return WEB_PAGE_VIEW_TYPE;
	}

	getDisplayText(): string {
		return this.currentTitle || "Web page";
	}

	getIcon(): string {
		return "globe";
	}

	getState(): Record<string, unknown> {
		// Obsidian writes this to workspace.json, so keep incognito addresses out of it.
		if (this.plugin.settings.incognitoMode) return this.sourcePath ? { file: this.sourcePath } : {};
		return {
			url: this.currentUrl,
			title: this.currentTitle,
			sourcePath: this.sourcePath || undefined,
			// Lets Obsidian match this tab to its file.
			file: this.sourcePath || undefined,
		};
	}

	async setState(state: Record<string, unknown>, result: ViewStateResult): Promise<void> {
		await super.setState(state, result);
		const parsed = parseWebPageState(state);
		if (parsed) {
			this.sourcePath = parsed.sourcePath ?? "";
			this.showUrl(parsed.url, parsed.title);
			return;
		}

		// Opening a file from the vault passes only its path.
		const file = typeof state.file === "string" ? this.app.vault.getAbstractFileByPath(state.file) : null;
		if (!(file instanceof TFile)) return;
		const note = await parsePageNote(this.app, file);
		if (note) {
			this.sourcePath = file.path;
			this.showUrl(note.url, note.title);
		} else {
			new Notice(`${file.name} does not contain a web address.`);
		}
	}

	async onOpen(): Promise<void> {
		const container = getViewContentContainer(this.containerEl);
		container.empty();
		container.addClass("local-html-browser-page-view");

		const header = container.createDiv({ cls: "local-html-browser-page-header" });
		this.backBtn = this.addButton(header, "arrow-left", "Back", () => this.manager?.goBack());
		this.backBtn.disabled = true;
		this.pageTitleEl = header.createSpan({ cls: "local-html-browser-page-title", text: "Loading..." });
		const actions = header.createDiv({ cls: "local-html-browser-page-actions" });
		this.addButton(actions, "rotate-cw", "Reload (Shift: ignore cache)", (event) => this.reload(event.shiftKey));
		this.addButton(actions, "save", "Save page note", () => void this.saveNote());
		this.addButton(actions, "panel-top", "Open in full browser", () => {
			void this.plugin.openInBrowser(this.currentUrl);
		});

		this.findBar = new FindBar(container, () => this.manager);
		const content = container.createDiv({ cls: "local-html-browser-page-content" });

		this.manager = new BrowserManager(content, this.plugin.settings, {
			onLoadingChange: (loading) => this.pageTitleEl?.toggleClass("is-loading", loading),
			onNavigate: (url, record) => {
				this.currentUrl = url;
				if (record) this.plugin.recordVisit(url, this.currentTitle);
				this.persist();
			},
			onTitleChange: (title) => {
				this.setPageTitle(title);
				this.plugin.historyManager.updateTitleForUrl(this.currentUrl, title);
				this.persist();
			},
			onFaviconChange: () => undefined,
			onHistoryStateChange: (back) => {
				if (this.backBtn) this.backBtn.disabled = !back;
			},
			onConsoleMessage: (message) => this.devTools.handleConsoleMessage(message),
			onOpenInNewTab: (url) => void this.plugin.openInBrowser(url),
			onShortcut: (name) => this.handleShortcut(name),
			onFindResult: (current, total) => this.findBar?.setResult(current, total),
			onOpenExternally: (url) => void this.plugin.openExternally(url),
			onEngineChange: () => undefined,
		});
		if (this.currentUrl) this.showUrl(this.currentUrl, this.currentTitle);
	}

	async onClose(): Promise<void> {
		this.plugin.unregisterOpenPage(this.currentUrl, this.sourcePath);
		this.manager?.destroy();
		this.manager = null;
	}

	reload(ignoreCache = false): void {
		this.manager?.reload(ignoreCache);
	}

	getUrl(): string {
		return this.currentUrl;
	}

	getTitle(): string {
		return this.currentTitle;
	}

	capture(): Promise<ArrayBuffer | null> {
		return this.manager?.capture() ?? Promise.resolve(null);
	}

	applySettings(): void {
		this.manager?.applySettings();
	}

	private showUrl(url: string, title: string): void {
		this.currentUrl = url;
		if (title) this.setPageTitle(title);
		if (this.manager && this.manager.getUrl() !== url) this.manager.loadUrl(url, false);
	}

	private setPageTitle(title: string): void {
		this.currentTitle = title;
		this.pageTitleEl?.setText(title);
		this.plugin.refreshTabHeader(this.leaf);
	}

	private handleShortcut(name: ShortcutName): boolean {
		if (name === "find") this.findBar?.open();
		else if (name === "reload" || name === "hard-reload") this.reload(name === "hard-reload");
		else if (name === "zoom-in") this.manager?.stepZoom(1);
		else if (name === "zoom-out") this.manager?.stepZoom(-1);
		else if (name === "zoom-reset") this.manager?.stepZoom(0);
		else if (name === "back") this.manager?.goBack();
		else if (name === "forward") this.manager?.goForward();
		else return false;
		return true;
	}

	private async saveNote(): Promise<void> {
		const file = await this.plugin.savePageNote(this.currentUrl, this.currentTitle || "Web page");
		if (!file) return;
		this.sourcePath = file.path;
		this.persist();
		new Notice(`Saved page note: ${file.path}`);
	}

	private persist(): void {
		this.app.workspace.requestSaveLayout();
		if (!this.currentUrl) return;
		this.plugin.registerOpenPage({
			url: this.currentUrl,
			title: this.currentTitle || this.currentUrl,
			sourcePath: this.sourcePath || undefined,
		});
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

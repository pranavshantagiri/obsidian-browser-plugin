import {
	App,
	Notice,
	PluginSettingTab,
	Setting,
	type SettingDefinition,
	type SettingDefinitionControl,
	type SettingDefinitionGroup,
	type SettingDefinitionItem,
} from "obsidian";
import type LocalHtmlBrowserPlugin from "../main";
import { DEFAULT_SETTINGS, type BrowserPluginSettings } from "../types";
import { clearBrowsingData } from "../utils/session";
import { confirmDialog } from "../ui/confirm-modal";
import {
	detectCompatibility,
	formatCompatibilityReport,
} from "../browser/compatibility";
import { nodeInstanceOf } from "../utils/obsidian-compat";

type BooleanSettingKey = {
	[K in keyof BrowserPluginSettings]: BrowserPluginSettings[K] extends boolean ? K : never;
}[keyof BrowserPluginSettings];

type SettingsKey = keyof BrowserPluginSettings;

const SECURITY_WARNINGS: Partial<Record<BooleanSettingKey, string>> = {
	enableJavaScript: "Disabling JavaScript will break most modern web pages.",
	allowLocalFileAccess: "Local file access allows pages to read other files on your system.",
	sandboxMode: "Sandbox mode may break pages that rely on certain browser APIs.",
};

const SEARCH_DESC = "Used when you type words instead of an address. %s is replaced by the words; leave empty to turn searching off.";
const CLEAR_DESC = "Signs you out of websites and deletes data that local apps saved in the browser. History and bookmarks are kept.";

function textSetting(
	name: string,
	desc: string,
	key: SettingsKey,
	placeholder?: string,
): SettingDefinitionControl<SettingsKey> {
	return {
		name,
		desc,
		control: {
			type: "text",
			key,
			defaultValue: "",
			placeholder,
		},
	};
}

function toggleSetting(
	name: string,
	desc: string,
	key: BooleanSettingKey,
): SettingDefinitionControl<SettingsKey> {
	return {
		name,
		desc,
		control: {
		 type: "toggle",
		 key,
		 defaultValue: false,
		},
	};
}

function settingsGroup(heading: string, items: SettingDefinition[]): SettingDefinitionGroup {
	return {
		type: "group",
		heading,
		items,
	};
}

/** Plugin settings tab with security warnings and compatibility report. */
export class BrowserSettingTab extends PluginSettingTab {
	constructor(app: App, private plugin: LocalHtmlBrowserPlugin) {
		super(app, plugin);
	}

	/**
	 * The default implementation saves the bare settings object as the plugin's whole
	 * data file, which erases history, bookmarks and tabs. Save through the plugin instead.
	 */
	async setControlValue(key: string, value: unknown): Promise<void> {
		if (!(key in this.plugin.settings)) return;
		this.warnAbout(key as SettingsKey, value);
		Object.assign(this.plugin.settings, { [key]: value });
		await this.plugin.saveSettings();
	}

	/** Legacy settings UI for Obsidian 1.12.x (before declarative settings). */
	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		this.addTextSetting(
			containerEl,
			"Home URL",
			"Default page when clicking home (file:// path or URL)",
			"homeUrl",
			"file:///C:/Projects/site/index.html",
		);
		this.addTextSetting(containerEl, "Search address", SEARCH_DESC, "searchUrl", DEFAULT_SETTINGS.searchUrl);
		this.addToggleSetting(containerEl, "Show status bar", "Show the engine and page status bar in the browser view", "showStatusBar");
		this.addTextSetting(containerEl, "Download directory", "Folder the save dialog starts in (leave empty for the system default)", "downloadDirectory");
		this.addToggleSetting(
			containerEl,
			"Open vault HTML as page",
			"Open .html files in the vault as live pages. Restart Obsidian after changing this.",
			"openVaultHtmlAsPage",
		);
		this.addTextSetting(containerEl, "Page notes folder", "Where .webpage notes are saved (vault-relative)", "pageNotesFolder");
		this.addToggleSetting(
			containerEl,
			"Restore session on startup",
			"Reopen your last browser tabs when you launch Obsidian or open the browser. Turn off if reopen uses too much memory.",
			"restoreSessionOnStartup",
		);
		new Setting(containerEl)
			.setName("Max tabs to restore")
			.setDesc("Limits how many tabs reopen after a restart (1–50). Helps when many sites were left open.")
			.addText((text) => {
				text.setValue(String(this.plugin.settings.maxRestoredTabs ?? 5));
				text.setPlaceholder("5");
				text.onChange(async (value) => {
					const parsed = Number.parseInt(value, 10);
					if (!Number.isFinite(parsed) || parsed < 1) return;
					this.plugin.settings.maxRestoredTabs = Math.min(50, parsed);
					await this.plugin.saveSettings();
				});
			});
		new Setting(containerEl)
			.setName("Clear saved session")
			.setDesc("Forget saved browser tabs and standalone page tabs so the next launch starts fresh.")
			.addButton((btn) =>
				btn.setButtonText("Clear session").setWarning().onClick(async () => {
					await this.plugin.clearSavedSession();
					new Notice("Saved browser session cleared");
				}),
			);

		new Setting(containerEl).setName("Security").setHeading();
		this.addToggleSetting(containerEl, "Enable JavaScript", "Allow JavaScript execution in the browser. Required for interactive pages.", "enableJavaScript");
		this.addToggleSetting(containerEl, "Allow local file access", "Let local pages load other local files, such as modules and data. Websites never get this.", "allowLocalFileAccess");
		this.addToggleSetting(containerEl, "Sandbox mode", "Enable Electron sandbox for webview (restricts some APIs).", "sandboxMode");
		this.addToggleSetting(containerEl, "Incognito mode", "Keep cookies and storage in memory only, and do not record history or tabs.", "incognitoMode");
		this.addToggleSetting(containerEl, "Block external internet", "Block all web traffic except this computer (localhost), including requests made by local pages.", "blockExternalInternet");
		this.addToggleSetting(containerEl, "Allow mixed content", "Allow HTTP resources on HTTPS pages", "allowMixedContent");

		this.addClearData(new Setting(containerEl).setName("Clear browsing data").setDesc(CLEAR_DESC));

		new Setting(containerEl).setName("Live development").setHeading();
		this.addToggleSetting(containerEl, "Auto refresh", "Reload the page when a watched file changes", "autoRefresh");
		this.addToggleSetting(containerEl, "Watch file changes", "Watch the page and the HTML, CSS, script and image files in its folder", "watchFileChanges");
		this.addToggleSetting(containerEl, "Refresh on save", "Refresh when vault files are saved (if URL matches)", "refreshOnSave");

		new Setting(containerEl).setName("Developer tools").setHeading();
		this.addToggleSetting(containerEl, "Forward console logs", "Forward webview warn/error output to the developer console", "forwardConsoleLogs");

		new Setting(containerEl).setName("Compatibility").setHeading();
		const compatSetting = new Setting(containerEl)
			.setName("Environment report")
			.setDesc("Detected runtime capabilities and limitations");
		compatSetting.addButton((btn) =>
			btn.setButtonText("Refresh").onClick(() => {
				this.refreshCompatibilityReport(compatSetting.settingEl);
			}),
		);
		compatSetting.settingEl.createEl("pre", {
			cls: "local-html-browser-compat-report",
			text: formatCompatibilityReport(detectCompatibility(this.app)),
		});
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		return [
			textSetting(
				"Home URL",
				"Default page when clicking home (file:// path or URL)",
				"homeUrl",
				"file:///C:/Projects/site/index.html",
			),
			textSetting("Search address", SEARCH_DESC, "searchUrl", DEFAULT_SETTINGS.searchUrl),
			toggleSetting("Show status bar", "Show the engine and page status bar in the browser view", "showStatusBar"),
			textSetting(
				"Download directory",
				"Folder the save dialog starts in (leave empty for the system default)",
				"downloadDirectory",
			),
			toggleSetting(
				"Open vault HTML as page",
				"Open .html files in the vault as live pages. Restart Obsidian after changing this.",
				"openVaultHtmlAsPage",
			),
			textSetting(
				"Page notes folder",
				"Where .webpage notes are saved (vault-relative)",
				"pageNotesFolder",
			),
			toggleSetting(
				"Restore session on startup",
				"Reopen your last browser tabs when you launch Obsidian or open the browser. Turn off if reopen uses too much memory.",
				"restoreSessionOnStartup",
			),
			{
				name: "Max tabs to restore",
				desc: "Limits how many tabs reopen after a restart (1–50). Helps when many sites were left open.",
				render: (setting) => {
					setting.addText((text) => {
						text.setValue(String(this.plugin.settings.maxRestoredTabs ?? 5));
						text.setPlaceholder("5");
						text.onChange(async (value) => {
							const parsed = Number.parseInt(value, 10);
							if (!Number.isFinite(parsed) || parsed < 1) return;
							this.plugin.settings.maxRestoredTabs = Math.min(50, parsed);
							await this.plugin.saveSettings();
						});
					});
				},
			},
			{
				name: "Clear saved session",
				desc: "Forget saved browser tabs and standalone page tabs so the next launch starts fresh.",
				render: (setting) => {
					setting.addButton((btn) =>
						btn.setButtonText("Clear session").setWarning().onClick(async () => {
							await this.plugin.clearSavedSession();
							new Notice("Saved browser session cleared");
						}),
					);
				},
			},
			settingsGroup("Security", [
				toggleSetting(
					"Enable JavaScript",
					"Allow JavaScript execution in the browser. Required for interactive pages.",
					"enableJavaScript",
				),
				toggleSetting(
					"Allow local file access",
					"Let local pages load other local files, such as modules and data. Websites never get this.",
					"allowLocalFileAccess",
				),
				toggleSetting(
					"Sandbox mode",
					"Enable Electron sandbox for webview (restricts some APIs).",
					"sandboxMode",
				),
				toggleSetting(
					"Incognito mode",
					"Keep cookies and storage in memory only, and do not record history or tabs.",
					"incognitoMode",
				),
				toggleSetting(
					"Block external internet",
					"Block all web traffic except this computer (localhost), including requests made by local pages.",
					"blockExternalInternet",
				),
				toggleSetting(
					"Allow mixed content",
					"Allow HTTP resources on HTTPS pages",
					"allowMixedContent",
				),
				{ name: "Clear browsing data", desc: CLEAR_DESC, render: (setting) => this.addClearData(setting) },
			]),
			settingsGroup("Live development", [
				toggleSetting("Auto refresh", "Reload the page when a watched file changes", "autoRefresh"),
				toggleSetting(
					"Watch file changes",
					"Watch the page and the HTML, CSS, script and image files in its folder",
					"watchFileChanges",
				),
				toggleSetting(
					"Refresh on save",
					"Refresh when vault files are saved (if URL matches)",
					"refreshOnSave",
				),
			]),
			settingsGroup("Developer tools", [
				toggleSetting(
					"Forward console logs",
					"Forward webview warn/error output to the developer console",
					"forwardConsoleLogs",
				),
			]),
			settingsGroup("Compatibility", [
				{
					name: "Environment report",
					desc: "Detected runtime capabilities and limitations",
					render: (setting) => {
						setting.addButton((btn) =>
							btn.setButtonText("Refresh").onClick(() => {
								this.refreshCompatibilityReport(setting.settingEl);
							}),
						);
						setting.settingEl.createEl("pre", {
							cls: "local-html-browser-compat-report",
							text: formatCompatibilityReport(detectCompatibility(this.app)),
						});
					},
				},
			]),
		];
	}

	private refreshCompatibilityReport(container: HTMLElement): void {
		const reportEl = container.querySelector(".local-html-browser-compat-report");
		if (nodeInstanceOf(reportEl, HTMLElement)) {
			reportEl.setText(formatCompatibilityReport(detectCompatibility(this.app)));
		}
	}

	private warnAbout(key: SettingsKey, value: unknown): void {
		const warning = SECURITY_WARNINGS[key as BooleanSettingKey];
		// JavaScript is risky to turn off; the others are risky to turn on.
		const risky = key === "enableJavaScript" ? value === false : value === true;
		if (warning && risky && this.plugin.settings.showSecurityWarnings) new Notice(warning, 8000);
	}

	private addClearData(setting: Setting): void {
		setting.addButton((btn) =>
			btn.setButtonText("Clear data").onClick(async () => {
				const confirmed = await confirmDialog(this.app, {
					title: "Clear browsing data?",
					text: "This signs you out of websites and deletes data saved by your local pages and apps. It cannot be undone.",
					confirm: "Clear data",
					cancel: "Cancel",
				});
				if (!confirmed) return;
				btn.setDisabled(true);
				try {
					await clearBrowsingData();
					new Notice("Cookies, site storage and cache cleared");
				} catch (error) {
					new Notice(`Could not clear browsing data: ${error instanceof Error ? error.message : String(error)}`);
				}
				btn.setDisabled(false);
			}),
		);
	}

	private addTextSetting(
		container: HTMLElement,
		name: string,
		desc: string,
		key: Extract<SettingsKey, "homeUrl" | "searchUrl" | "downloadDirectory" | "pageNotesFolder">,
		placeholder?: string,
	): void {
		new Setting(container)
			.setName(name)
			.setDesc(desc)
			.addText((text) => {
				text.setValue(String(this.plugin.settings[key] ?? ""));
				if (placeholder) text.setPlaceholder(placeholder);
				text.onChange(async (value) => {
					this.plugin.settings[key] = value;
					await this.plugin.saveSettings();
				});
			});
	}

	private addToggleSetting(
		container: HTMLElement,
		name: string,
		desc: string,
		key: BooleanSettingKey,
	): void {
		new Setting(container)
			.setName(name)
			.setDesc(desc)
			.addToggle((toggle) => {
				toggle.setValue(this.plugin.settings[key]);
				toggle.onChange(async (value) => {
					this.warnAbout(key, value);
					this.plugin.settings[key] = value;
					await this.plugin.saveSettings();
				});
			});
	}
}

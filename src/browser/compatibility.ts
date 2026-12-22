import { Platform, type App } from "obsidian";
import type {
	BrowserEngineType,
	BrowserPluginSettings,
	CompatibilityInfo,
} from "../types";
import { hasNodeRequire, hasElectronModule } from "../utils/electron";
import { getActiveDocument, createElement } from "../utils/dom";
import { readProcessVersion } from "../utils/node-modules";

function getPlatformName(): string {
	if (Platform.isWin) return "windows";
	if (Platform.isMacOS) return "macos";
	if (Platform.isLinux) return "linux";
	if (Platform.isIosApp) return "ios";
	if (Platform.isAndroidApp) return "android";
	return "unknown";
}

/**
 * Detect runtime environment and determine the best available browser engine.
 */
export function detectCompatibility(app?: App): CompatibilityInfo {
	const limitations: string[] = [];
	const obsidianVersion = app?.version ?? "unknown";

	let electronVersion = "unknown";
	let chromiumVersion = "unknown";
	let nodeVersion = "unknown";
	try {
		electronVersion = readProcessVersion("electron");
		chromiumVersion = readProcessVersion("chrome");
		nodeVersion = readProcessVersion("node");
	} catch {
		limitations.push("process.versions unavailable — running in restricted context.");
	}

	const platform = getPlatformName();
	const webviewCheck = checkWebviewAvailability();

	if (!webviewCheck.available) {
		limitations.push(webviewCheck.reason);
		limitations.push("Iframe fallback: many sites and local apps will not load, and find, zoom and developer tools are off.");
	}

	if (!hasNodeRequire()) {
		limitations.push("Node.js require unavailable — local file dialogs and fs access may be limited.");
	}

	const engineRecommendation: BrowserEngineType = webviewCheck.available
		? "webview"
		: hasNodeRequire()
			? "iframe-blob"
			: "unavailable";

	return {
		obsidianVersion,
		electronVersion,
		chromiumVersion,
		nodeVersion,
		platform,
		webviewAvailable: webviewCheck.available,
		webviewReason: webviewCheck.reason,
		engineRecommendation,
		limitations,
	};
}

/** Test whether <webview> can be created in the current window. */
function checkWebviewAvailability(): { available: boolean; reason: string } {
	if (!hasNodeRequire()) {
		return {
			available: false,
			reason:
				"Electron APIs unavailable. Mobile and restricted contexts do not support <webview>.",
		};
	}

	try {
		getActiveDocument();
		const test = createElement("webview");
		if (test.tagName.toLowerCase() !== "webview") {
			return {
				available: false,
				reason: "Custom element <webview> is not registered in this Electron BrowserWindow.",
			};
		}

		const electron = hasElectronModule();
		if (!electron) {
			return {
				available: false,
				reason: "Could not load electron module to verify webview support.",
			};
		}

		return { available: true, reason: "Electron <webview> tag is available." };
	} catch (e) {
		return {
			available: false,
			reason: `Webview creation failed: ${e instanceof Error ? e.message : String(e)}. ` +
				"The host window may have webviewTag: false in webPreferences.",
		};
	}
}

/**
 * Build the webpreferences string. Web security is only ever relaxed for local pages.
 * The storage partition is a separate attribute and must not be set here.
 */
export function buildWebPreferences(settings: BrowserPluginSettings, local: boolean): string {
	const flag = (on: boolean): string => (on ? "yes" : "no");
	return [
		`javascript=${flag(settings.enableJavaScript)}`,
		`webSecurity=${flag(!(local && settings.allowLocalFileAccess))}`,
		`allowRunningInsecureContent=${flag(settings.allowMixedContent)}`,
		"contextIsolation=yes",
		"nodeIntegration=no",
		`sandbox=${flag(settings.sandboxMode)}`,
	].join(",");
}

/** The user agent of plain Chrome. Some sites reject the Obsidian and Electron tokens. */
export function getUserAgent(): string {
	const system = Platform.isMacOS
		? "Macintosh; Intel Mac OS X 10_15_7"
		: Platform.isWin
			? "Windows NT 10.0; Win64; x64"
			: "X11; Linux x86_64";
	const major = readProcessVersion("chrome").split(".")[0];
	const version = /^\d+$/.test(major) ? major : "138";
	return `Mozilla/5.0 (${system}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version}.0.0.0 Safari/537.36`;
}

/** Format compatibility info for display in settings UI. */
export function formatCompatibilityReport(info: CompatibilityInfo): string {
	const lines = [
		`App: ${info.obsidianVersion}`,
		`Electron: ${info.electronVersion}`,
		`Chromium: ${info.chromiumVersion}`,
		`Node.js: ${info.nodeVersion}`,
		`Platform: ${info.platform}`,
		`Webview: ${info.webviewAvailable ? "Available" : "Unavailable"}`,
		`Reason: ${info.webviewReason}`,
		`Recommended engine: ${info.engineRecommendation}`,
	];

	if (info.limitations.length > 0) {
		lines.push("", "Known limitations:");
		info.limitations.forEach((l) => lines.push(`• ${l}`));
	}

	return lines.join("\n");
}

import type { BrowserPluginSettings } from "../types";
import { nodeRequire } from "./electron";
import { generateId, pathKind } from "./paths";
import { Logger } from "./logger";
import { PermissionPolicy, type PermissionPrompt } from "./permissions";

const log = new Logger("session");

/** Logins and storage live here. Renaming it would sign users out of everything. */
export const PERSISTENT_PARTITION = "persist:local-html-browser";
/** Written to disk by 1.2.x "incognito"; only referenced so it can be cleared. */
const LEGACY_INCOGNITO_PARTITION = "persist:local-html-browser-incognito";

/** Nothing listens on port 1; loopback hosts bypass the proxy by default in Chromium. */
const BLOCKING_PROXY = "http://127.0.0.1:1";

type Callable = (...args: unknown[]) => unknown;

function read(target: unknown, key: string): unknown {
	if ((typeof target !== "object" && typeof target !== "function") || target === null) return undefined;
	return (target as Record<string, unknown>)[key];
}

async function invoke(target: unknown, method: string, ...args: unknown[]): Promise<unknown> {
	const fn = read(target, method);
	if (typeof fn !== "function") throw new Error(`${method} is unavailable`);
	return await Promise.resolve(Reflect.apply(fn as Callable, target, args));
}

function getRemote(): unknown {
	return read(nodeRequire("electron"), "remote");
}

async function getSession(partition: string): Promise<unknown> {
	return invoke(read(getRemote(), "session"), "fromPartition", partition);
}

let permissions = new PermissionPolicy(() => Promise.resolve(false));

/** Set how the user is asked when a page wants the camera, location and so on. */
export function setPermissionPrompt(prompt: PermissionPrompt): void {
	permissions = new PermissionPolicy(prompt);
}

/** Electron grants every permission to every site unless a handler says otherwise. */
async function guardPermissions(session: unknown): Promise<void> {
	const onRequest = (_contents: unknown, permission: unknown, callback: unknown, details: unknown): void => {
		const text = (key: string): string => {
			const value = read(details, key);
			return typeof value === "string" ? value : "";
		};
		const types = read(details, "mediaTypes");
		const mediaTypes = ["audio", "video"].filter((type) => Array.isArray(types) && types.includes(type));
		void permissions
			.decide(String(permission), text("securityOrigin") || text("requestingUrl"), mediaTypes)
			.then((allowed) => {
				if (typeof callback === "function") Reflect.apply(callback as Callable, undefined, [allowed]);
			});
	};
	await invoke(session, "setPermissionRequestHandler", onRequest);
	// Status checks must be answered at once, so they always say no. Pages can still ask.
	await invoke(session, "setPermissionCheckHandler", () => false);
}

let incognitoPartition: string | null = null;

/** Partition for the current mode. Incognito has no "persist:" prefix, so it stays in memory. */
export function getPartition(settings: BrowserPluginSettings): string {
	if (!settings.incognitoMode) {
		incognitoPartition = null;
		return PERSISTENT_PARTITION;
	}
	incognitoPartition ??= `local-html-browser-incognito-${generateId()}`;
	return incognitoPartition;
}

const applied = new Map<string, Promise<boolean>>();

/**
 * Apply network and download settings to a partition.
 * Resolves false when external traffic should be blocked but could not be.
 */
export function applySessionPolicy(partition: string, settings: BrowserPluginSettings): Promise<boolean> {
	const key = `${partition}|${String(settings.blockExternalInternet)}|${settings.downloadDirectory}`;
	let pending = applied.get(key);
	if (!pending) {
		applied.clear();
		pending = configure(partition, settings.blockExternalInternet, settings.downloadDirectory);
		applied.set(key, pending);
	}
	return pending;
}

async function configure(partition: string, block: boolean, downloads: string): Promise<boolean> {
	try {
		const session = await getSession(partition);
		await guardPermissions(session);
		await invoke(session, "setProxy", block ? { proxyRules: BLOCKING_PROXY } : { mode: "system" });
		await invoke(session, "closeAllConnections");
		try {
			const fallback = await invoke(read(getRemote(), "app"), "getPath", "downloads");
			const folder = downloads && pathKind(downloads) === "directory" ? downloads : fallback;
			if (typeof folder === "string") await invoke(session, "setDownloadPath", folder);
		} catch (error) {
			log.warn("Could not set the download folder:", error);
		}
		return true;
	} catch (error) {
		log.warn("Could not configure the browser session:", error);
		return !block;
	}
}

/** Delete cookies, storage and cache for every partition this plugin has used. */
export async function clearBrowsingData(): Promise<void> {
	permissions.reset();
	const partitions = [PERSISTENT_PARTITION, LEGACY_INCOGNITO_PARTITION];
	if (incognitoPartition) partitions.push(incognitoPartition);
	for (const partition of partitions) {
		const session = await getSession(partition);
		await invoke(session, "clearStorageData");
		await invoke(session, "clearCache");
	}
}

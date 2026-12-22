import { SUPPORTED_EXTENSIONS } from "../types";
import { getFs, getPath } from "./electron";

const DEFAULT_SEARCH_URL = "https://duckduckgo.com/?q=%s";

/** Percent-encode a filesystem path for use inside a file:// URL. */
function encodePath(path: string): string {
	return encodeURI(path).replace(/#/g, "%23").replace(/\?/g, "%3F");
}

/**
 * Convert a filesystem path to a file:// URL compatible with Chromium.
 * Handles Windows drive letters, UNC paths, and reserved characters such as "#".
 */
export function pathToFileUrl(filePath: string): string {
	const normalized = encodePath(filePath.replace(/\\/g, "/"));

	if (/^[a-zA-Z]:/.test(normalized)) return `file:///${normalized}`;
	if (normalized.startsWith("//")) return `file:${normalized}`;
	if (normalized.startsWith("/")) return `file://${normalized}`;
	return `file:///${normalized}`;
}

/** Extract the filesystem path from a file:// URL, ignoring any query or hash route. */
export function fileUrlToPath(url: string): string | null {
	if (!/^file:\/\//i.test(url)) return null;

	let path = url.slice("file://".length).split(/[?#]/)[0];
	if (/^\/[a-zA-Z]:/.test(path)) {
		path = path.slice(1);
	} else if (path && !path.startsWith("/")) {
		// file://server/share -> \\server\share
		path = `//${path}`;
	}

	try {
		path = decodeURIComponent(path);
	} catch {
		// A literal "%" in a hand-typed URL; use the text as it is.
	}
	return path.replace(/\//g, getPathSeparator());
}

/** Get platform-specific path separator. */
export function getPathSeparator(): string {
	return getPath()?.sep ?? "/";
}

/** Whether a path exists on disk, and what it is. */
export function pathKind(path: string): "file" | "directory" | null {
	try {
		const stat = getFs()?.statSync(path);
		if (!stat) return null;
		return stat.isDirectory() ? "directory" : "file";
	} catch {
		return null;
	}
}

/** Check if a path has a supported browser extension. */
export function isSupportedFile(filePath: string): boolean {
	const lower = filePath.toLowerCase();
	return SUPPORTED_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

/** Generate a unique ID for tabs, bookmarks, etc. */
export function generateId(): string {
	return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

/**
 * Turn a typed path into a URL. "#" and "?" are ambiguous: they may be part of a
 * file name (C#/x.html) or start a route (index.html#/today), so ask the disk.
 */
function typedPathToUrl(path: string): string {
	if (pathKind(path) === null) {
		for (let i = 0; i < path.length; i++) {
			if (path[i] !== "#" && path[i] !== "?") continue;
			if (pathKind(path.slice(0, i)) === "file") {
				return pathToFileUrl(path.slice(0, i)) + path.slice(i);
			}
		}
	}
	return pathToFileUrl(path);
}

export interface NormalizeOptions {
	/** Search template containing %s. Empty disables searching from the address bar. */
	searchUrl?: string;
	/** Folder that relative paths are resolved against (the vault). */
	basePath?: string;
}

/** Normalize user-entered text into a loadable URL. Returns "" when it is not loadable. */
export function normalizeInputToUrl(input: string, options: NormalizeOptions = {}): string {
	const trimmed = input.trim().replace(/^"(.*)"$/, "$1");
	if (!trimmed) return "";

	if (/^(https?|blob|data|about):/i.test(trimmed)) return trimmed;

	if (/^file:\/\//i.test(trimmed)) {
		if (trimmed.includes("#")) {
			const path = fileUrlToPath(trimmed);
			const whole = fileUrlToPath(trimmed.replace(/#/g, "%23"));
			if (path && whole && pathKind(path) !== "file" && pathKind(whole) !== null) {
				return pathToFileUrl(whole);
			}
		}
		return trimmed;
	}

	// Windows drive, UNC, and POSIX absolute paths
	if (/^[a-zA-Z]:[\\/]/.test(trimmed) || trimmed.startsWith("\\\\") || trimmed.startsWith("/")) {
		return typedPathToUrl(trimmed);
	}

	// Local dev servers: localhost:3000, 127.0.0.1:5173/app
	if (/^(localhost|127(?:\.\d+){3}|\[::1\])(:\d+)?([/?#]|$)/i.test(trimmed)) {
		return `http://${trimmed}`;
	}

	if (options.basePath) {
		const candidate = `${options.basePath}/${trimmed}`.replace(/\\/g, "/");
		if (pathKind(candidate.split(/[?#]/)[0]) !== null || pathKind(candidate) !== null) {
			return typedPathToUrl(candidate);
		}
	}

	if (looksLikeWebHost(trimmed)) return `https://${trimmed}`;

	const template = options.searchUrl ?? "";
	if (template) {
		const query = encodeURIComponent(trimmed);
		return template.includes("%s") ? template.replace("%s", () => query) : template + query;
	}

	return pathToFileUrl(trimmed);
}

/** Heuristic: hostname vs local file like index.html / photo.png. */
function looksLikeWebHost(input: string): boolean {
	if (/[\\\s]/.test(input) || input.startsWith(".")) return false;

	const hostPart = input.split(/[/?#]/)[0].replace(/:\d+$/, "");
	if (/^\d{1,3}(\.\d{1,3}){3}$/.test(hostPart)) return true;

	// Single-dot file names (index.html, logo.png) are local files, not hosts.
	if (isSupportedFile(hostPart) && hostPart.split(".").length === 2) return false;

	return /^(?:[\w-]+\.)+[a-zA-Z]{2,}$/.test(hostPart);
}

/** True for http(s) URLs that leave this machine. */
export function isExternalUrl(url: string): boolean {
	if (!/^https?:\/\//i.test(url)) return false;
	try {
		const host = new URL(url).hostname.toLowerCase();
		const loopback =
			host === "localhost" ||
			host.endsWith(".localhost") ||
			host === "[::1]" ||
			/^127(\.\d+){3}$/.test(host);
		return !loopback;
	} catch {
		return true;
	}
}

export { DEFAULT_SEARCH_URL };

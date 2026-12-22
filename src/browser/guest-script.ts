/** Messages a page's injected helper sends to the plugin. */
export type GuestMessage =
	| { type: "open"; url: string; newTab: boolean }
	| { type: "shortcut"; name: ShortcutName };

export const SHORTCUTS = [
	"new-tab",
	"close-tab",
	"reopen-tab",
	"next-tab",
	"previous-tab",
	"focus-address",
	"find",
	"reload",
	"hard-reload",
	"zoom-in",
	"zoom-out",
	"zoom-reset",
	"back",
	"forward",
] as const;

export type ShortcutName = (typeof SHORTCUTS)[number];

type KeyInfo = Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey">;

/** Map a key press to a browser action. Runs in the page too, so it must stay self-contained. */
export function matchShortcut(e: KeyInfo, isMac: boolean): string | null {
	const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
	const mod = isMac ? e.metaKey : e.ctrlKey;
	if (e.ctrlKey && !e.altKey && key === "Tab") return e.shiftKey ? "previous-tab" : "next-tab";
	if (key === "F5") return e.ctrlKey || e.shiftKey ? "hard-reload" : "reload";
	if (!isMac && e.altKey && !mod && key === "ArrowLeft") return "back";
	if (!isMac && e.altKey && !mod && key === "ArrowRight") return "forward";
	if (!mod || e.altKey) return null;
	if (e.shiftKey) {
		if (key === "t") return "reopen-tab";
		if (key === "r") return "hard-reload";
		if (key === "+" || key === "=") return "zoom-in";
		return null;
	}
	const keys: Record<string, string> = {
		t: "new-tab",
		w: "close-tab",
		l: "focus-address",
		f: "find",
		r: "reload",
		"=": "zoom-in",
		"+": "zoom-in",
		"-": "zoom-out",
		"0": "zoom-reset",
	};
	return Object.prototype.hasOwnProperty.call(keys, key) ? keys[key] : null;
}

/**
 * Obsidian blocks popups and file:// link clicks inside webviews, and key presses in a
 * page never reach the plugin. This helper reports them through a tokenised console message.
 */
export function buildGuestScript(token: string, isMac: boolean): string {
	return `(() => {
	if (window.__localHtmlBrowser) return;
	Object.defineProperty(window, "__localHtmlBrowser", { value: true });
	const send = console.debug.bind(console);
	const post = (message) => send(${JSON.stringify(token)} + JSON.stringify(message));
	const match = ${matchShortcut.toString()};
	const linkOf = (event) => event.composedPath().find((node) => node instanceof Element && node.matches("a[href], area[href]"));
	const onClick = (event) => {
		if (event.defaultPrevented || !event.isTrusted || event.button > 1) return;
		const link = linkOf(event);
		if (!link || link.hasAttribute("download") || typeof link.href !== "string") return;
		if (/^(mailto|tel):/i.test(link.href)) {
			event.preventDefault();
			post({ type: "open", url: link.href, newTab: false });
			return;
		}
		if (!/^(https?|file):/i.test(link.href)) return;
		const target = (link.target || "").toLowerCase();
		const newTab = event.button === 1 || event.ctrlKey || event.metaKey || (target !== "" && !["_self", "_top", "_parent"].includes(target));
		const samePage = link.href.split("#")[0] === location.href.split("#")[0];
		if (!newTab && (samePage || !/^file:/i.test(link.href) || window.top !== window)) return;
		event.preventDefault();
		post({ type: "open", url: link.href, newTab });
	};
	window.addEventListener("click", onClick);
	window.addEventListener("auxclick", onClick);
	window.addEventListener("keydown", (event) => {
		if (event.defaultPrevented || !event.isTrusted) return;
		const name = match(event, ${String(isMac)});
		if (!name) return;
		event.preventDefault();
		post({ type: "shortcut", name });
	});
	const open = window.open;
	window.open = function (url, ...rest) {
		let target = "";
		try { target = url ? new URL(url, document.baseURI).href : ""; } catch { /* not a URL */ }
		if (!/^(https?|file):/i.test(target)) return open.call(window, url, ...rest);
		if (navigator.userActivation?.isActive) post({ type: "open", url: target, newTab: true });
		return null;
	};
})();`;
}

/** Decode a console message sent by the helper. Page content is untrusted, so check every field. */
export function parseGuestMessage(raw: string, token: string): GuestMessage | null {
	if (!raw.startsWith(token)) return null;
	try {
		const value: unknown = JSON.parse(raw.slice(token.length));
		if (typeof value !== "object" || value === null) return null;
		const message = value as Record<string, unknown>;
		if (message.type === "open" && typeof message.url === "string" && /^(https?|file|mailto|tel):/i.test(message.url)) {
			return { type: "open", url: message.url, newTab: message.newTab === true };
		}
		const name = SHORTCUTS.find((shortcut) => shortcut === message.name);
		if (message.type === "shortcut" && name) return { type: "shortcut", name };
	} catch {
		// Not one of ours.
	}
	return null;
}

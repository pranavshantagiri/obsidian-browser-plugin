import { getFs, getPath } from "./electron";
import { fileUrlToPath } from "./paths";
import { Logger } from "./logger";

const log = new Logger("file-watcher");

/** Assets whose changes mean the page should be reloaded. Data files are left out on purpose. */
const ASSET_PATTERN = /\.(html?|css|m?js|svg|png|jpe?g|gif|webp|ico|woff2?)$/i;
const IGNORED_PATTERN = /(^|[\\/])(node_modules|\.git|\.obsidian)([\\/]|$)/;
const DEBOUNCE_MS = 200;

/** Whether a change to `changed` (relative to the page's folder) should reload `page`. */
export function shouldReload(changed: string | null, page: string): boolean {
	if (!changed) return true;
	if (changed === page) return true;
	// A Markdown or text preview does not depend on its neighbours.
	if (!/\.(html?|svg|xml)$/i.test(page)) return false;
	return !IGNORED_PATTERN.test(changed) && ASSET_PATTERN.test(changed);
}

/** Watches a local page and the assets in its folder for live reload. */
export class FileWatcher {
	private close: (() => void) | null = null;
	private watchedPath: string | null = null;
	private timer: number | null = null;

	constructor(private onChange: () => void) {}

	/** Start watching the file behind a URL. Watching the same file again is a no-op. */
	watch(url: string): void {
		const path = fileUrlToPath(url);
		if (path === this.watchedPath) return;
		this.stop();

		const fs = getFs();
		const pathMod = getPath();
		if (!path || !fs || !pathMod) return;

		const directory = pathMod.dirname(path);
		const page = path.slice(directory.length).replace(/^[\\/]+/, "");
		const listener = (_event: string, filename: string | null): void => {
			if (shouldReload(filename, page)) this.schedule();
		};

		for (const recursive of [true, false]) {
			try {
				const watcher = fs.watch(directory, { recursive }, listener);
				this.close = () => watcher.close();
				this.watchedPath = path;
				return;
			} catch (error) {
				if (!recursive) log.warn(`Could not watch ${directory}:`, error);
			}
		}
	}

	stop(): void {
		if (this.timer !== null) window.clearTimeout(this.timer);
		this.timer = null;
		try {
			this.close?.();
		} catch {
			// Already closed.
		}
		this.close = null;
		this.watchedPath = null;
	}

	private schedule(): void {
		if (this.timer !== null) window.clearTimeout(this.timer);
		this.timer = window.setTimeout(() => {
			this.timer = null;
			this.onChange();
		}, DEBOUNCE_MS);
	}
}

import type { ConsoleMessage } from "../types";
import { Logger } from "../utils/logger";

const log = new Logger("page");

/** Forwards page warnings and errors to Obsidian's console. */
export class DevToolsManager {
	constructor(private isEnabled: () => boolean) {}

	handleConsoleMessage(message: ConsoleMessage): void {
		if (!this.isEnabled()) return;
		const origin = `${message.source}:${message.line}`;
		if (message.level === "error") log.error(message.message, origin);
		else if (message.level === "warn") log.warn(message.message, origin);
	}
}

import { Platform, Scope, type Modifier } from "obsidian";
import { matchShortcut, SHORTCUTS, type ShortcutName } from "../browser/guest-script";

const BINDINGS: Array<[Modifier[], string]> = [
	[["Mod"], "t"],
	[["Mod"], "w"],
	[["Mod"], "l"],
	[["Mod"], "f"],
	[["Mod"], "r"],
	[["Mod"], "="],
	[["Mod"], "-"],
	[["Mod"], "0"],
	[["Mod", "Shift"], "t"],
	[["Mod", "Shift"], "r"],
	[["Mod", "Shift"], "="],
	[["Mod", "Shift"], "+"],
	[["Ctrl"], "Tab"],
	[["Ctrl", "Shift"], "Tab"],
	[[], "F5"],
	[["Mod"], "F5"],
	[["Alt"], "ArrowLeft"],
	[["Alt"], "ArrowRight"],
];

/**
 * Register browser shortcuts on a view scope, so they beat Obsidian's own hotkeys
 * while the browser is the active pane. `handler` returns false to let a key through.
 */
export function registerShortcuts(scope: Scope, handler: (name: ShortcutName) => boolean): void {
	for (const [modifiers, key] of BINDINGS) {
		scope.register(modifiers, key, (event) => {
			const name = SHORTCUTS.find((shortcut) => shortcut === matchShortcut(event, Platform.isMacOS));
			if (!name || !handler(name)) return;
			event.preventDefault();
			return false;
		});
	}
}

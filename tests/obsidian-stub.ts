// Just enough of the Obsidian API for modules under unit test.
export function parseYaml(text: string): unknown {
	const result: Record<string, unknown> = {};
	for (const line of text.split("\n")) {
		const match = /^([\w-]+):\s*(.*)$/.exec(line);
		if (!match) continue;
		if (match[2].startsWith('"')) result[match[1]] = JSON.parse(match[2]);
		else if (match[2].includes(": ")) throw new Error("Nested mappings are not allowed");
		else result[match[1]] = match[2];
	}
	return result;
}
export class FileSystemAdapter {}
export class TFile {}
export const setIcon = (): void => undefined;

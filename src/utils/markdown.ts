import { pathToFileUrl } from "./paths";

function escapeHtml(text: string): string {
	return text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}

function inline(escaped: string): string {
	return escaped
		.replace(/`([^`\n]+)`/g, "<code>$1</code>")
		.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
		.replace(/\*([^*\n]+)\*/g, "<em>$1</em>")
		.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (whole: string, label: string, href: string) => {
			// Relative, file, http(s) and mail links only — never javascript: or data:.
			const scheme = /^([a-z][a-z\d+.-]*):/i.exec(href)?.[1]?.toLowerCase();
			if (scheme && !["http", "https", "file", "mailto"].includes(scheme)) return whole;
			return `<a href="${href}">${label}</a>`;
		});
}

/** Minimal, safe Markdown preview. Raw HTML in the source is shown as text. */
export function markdownToHtml(markdown: string, title: string, directory: string): string {
	const blocks: string[] = [];
	const source = escapeHtml(markdown.replace(/\r\n/g, "\n"));

	source.split(/(```[\s\S]*?```)/).forEach((part) => {
		if (part.startsWith("```") && part.endsWith("```") && part.length >= 6) {
			blocks.push(`<pre><code>${part.slice(3, -3).replace(/^[^\n]*\n/, "")}</code></pre>`);
			return;
		}
		for (const block of part.split(/\n{2,}/)) {
			const text = block.trim();
			if (!text) continue;

			const lines = text.split("\n");
			let paragraph: string[] = [];
			let items: string[] = [];
			const flush = (): void => {
				if (paragraph.length) blocks.push(`<p>${paragraph.join("<br>")}</p>`);
				if (items.length) blocks.push(`<ul>${items.join("")}</ul>`);
				paragraph = [];
				items = [];
			};
			for (const line of lines) {
				const heading = /^(#{1,6})\s+(.*)$/.exec(line);
				const item = /^\s*[-*+]\s+(.*)$/.exec(line);
				if (heading) {
					flush();
					blocks.push(`<h${heading[1].length}>${inline(heading[2])}</h${heading[1].length}>`);
				} else if (item) {
					if (paragraph.length) flush();
					items.push(`<li>${inline(item[1])}</li>`);
				} else {
					if (items.length) flush();
					paragraph.push(inline(line));
				}
			}
			flush();
		}
	});

	return `<!DOCTYPE html>
<html><head><meta charset="utf-8">
<base href="${escapeHtml(pathToFileUrl(directory).replace(/\/?$/, "/"))}">
<title>${escapeHtml(title)}</title>
<style>
:root { color-scheme: light dark; }
body { font-family: system-ui, sans-serif; max-width: 800px; margin: 2rem auto; line-height: 1.6; padding: 0 1rem; }
pre { padding: 1rem; overflow-x: auto; border-radius: 4px; background: rgba(128,128,128,.15); }
code { font-family: ui-monospace, monospace; }
</style></head><body>${blocks.join("\n")}</body></html>`;
}

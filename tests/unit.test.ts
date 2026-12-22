import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { after, describe, it } from "node:test";

(globalThis as Record<string, unknown>).window = { require: createRequire(join(process.cwd(), "package.json")) };

import { PermissionPolicy, permissionOrigin } from "../src/utils/permissions";
import { buildGuestScript, matchShortcut, parseGuestMessage } from "../src/browser/guest-script";
import { buildWebpageFileContent, parseWebpageFile } from "../src/page-notes/page-notes";
import { TabManager } from "../src/tabs/tab-manager";
import { rankSuggestions } from "../src/ui/address-suggest";
import { shouldReload } from "../src/utils/file-watcher";
import { markdownToHtml } from "../src/utils/markdown";
import { fileUrlToPath, isExternalUrl, normalizeInputToUrl, pathToFileUrl } from "../src/utils/paths";
import { parsePluginData } from "../src/utils/plugin-data";

const root = mkdtempSync(join(tmpdir(), "lhb-"));
mkdirSync(join(root, "c#dir"));
writeFileSync(join(root, "index.html"), "");
writeFileSync(join(root, "c#dir", "x.html"), "");
after(() => rmSync(root, { recursive: true, force: true }));

const search = { searchUrl: "https://search.test/?q=%s" };

describe("addresses", () => {
	it("round-trips paths with reserved characters", () => {
		for (const path of ["C:\\a b\\c#d\\100%.html", "C:\\what?\\é.html"]) {
			assert.equal(fileUrlToPath(pathToFileUrl(path))?.replace(/\//g, "\\"), path);
		}
		assert.equal(pathToFileUrl("C:\\c#\\x.html"), "file:///C:/c%23/x.html");
		assert.equal(pathToFileUrl("\\\\nas\\share\\a.html"), "file://nas/share/a.html");
	});
	it("ignores routes and survives bad escapes", () => {
		assert.equal(fileUrlToPath("file:///C:/a/i.html?x=1#/today"), ["C:", "a", "i.html"].join(sep));
		assert.equal(fileUrlToPath("file:///C:/100%.html"), ["C:", "100%.html"].join(sep));
		assert.equal(fileUrlToPath("https://a.test/"), null);
	});
	it("tells a # in a folder name from a hash route", () => {
		assert.equal(normalizeInputToUrl(join(root, "index.html") + "#/today"), pathToFileUrl(join(root, "index.html")) + "#/today");
		const hashed = pathToFileUrl(join(root, "c#dir", "x.html"));
		assert.equal(normalizeInputToUrl(join(root, "c#dir", "x.html")), hashed);
		assert.equal(normalizeInputToUrl(hashed.replace("%23", "#")), hashed);
	});
	it("recognises hosts, dev servers and vault files", () => {
		assert.equal(normalizeInputToUrl("example.com/a", search), "https://example.com/a");
		assert.equal(normalizeInputToUrl("google.com.in", search), "https://google.com.in");
		assert.equal(normalizeInputToUrl("localhost:5173", search), "http://localhost:5173");
		assert.equal(normalizeInputToUrl("127.0.0.1:80/x", search), "http://127.0.0.1:80/x");
		assert.equal(normalizeInputToUrl("index.html#/a", { ...search, basePath: root }), pathToFileUrl(join(root, "index.html")) + "#/a");
	});
	it("searches for everything else", () => {
		assert.equal(normalizeInputToUrl("what is c# & $& ?", search), "https://search.test/?q=" + encodeURIComponent("what is c# & $& ?"));
		assert.equal(normalizeInputToUrl("javascript:alert(1)", search), "https://search.test/?q=javascript%3Aalert(1)");
		assert.equal(normalizeInputToUrl("  "), "");
	});
	it("leaves blob and data URLs alone", () => {
		assert.equal(normalizeInputToUrl("blob:app://obsidian.md/1"), "blob:app://obsidian.md/1");
	});
	it("knows which addresses leave the computer", () => {
		for (const url of ["https://a.test/", "http://192.168.1.2/", "http://localhost.evil.test/", "http://127.0.0.1.evil.test/"]) assert.equal(isExternalUrl(url), true, url);
		for (const url of ["http://localhost:3000/", "http://127.0.0.1/", "http://[::1]:8080/", "file:///C:/a"]) assert.equal(isExternalUrl(url), false, url);
	});
});

describe("saved data", () => {
	it("recovers settings that 1.2.x wrote at the top level", () => {
		assert.equal(parsePluginData({ homeUrl: "https://a.test/", incognitoMode: true }).settings?.homeUrl, "https://a.test/");
		assert.equal(parsePluginData({ settings: { homeUrl: "b" }, homeUrl: "a" }).settings?.homeUrl, "b");
	});
	it("ignores damaged data", () => {
		assert.deepEqual(parsePluginData("nope"), {});
		const data = parsePluginData({ history: [{ id: 1 }, null], bookmarks: "x", session: { tabs: [] } });
		assert.deepEqual(data.history, []);
		assert.equal(data.session, undefined);
	});
	it("round-trips page notes with awkward titles", () => {
		for (const title of ["Plain", "SPA: demo", 'Say "hi" # now', "---"]) {
			const url = "file:///C:/a---b/i.html#/today";
			assert.deepEqual(parseWebpageFile(buildWebpageFileContent(url, title), "x"), { url, title });
		}
	});
	it("reads page notes that 1.2.x wrote with an unquoted colon", () => {
		assert.deepEqual(parseWebpageFile("---\nurl: https://a.test/\ntitle: SPA: demo\n---\n", "x"), { url: "https://a.test/", title: "SPA: demo" });
		assert.equal(parseWebpageFile("---\ntitle: a: b\n---\n", "x"), null);
	});
});

describe("tabs", () => {
	it("keeps pinned tabs first and safe from bulk close", () => {
		const tabs = new TabManager();
		const [a, b, c] = ["a", "b", "c"].map((name) => tabs.createTab(`https://${name}.test/`, name));
		tabs.togglePin(c.id);
		assert.deepEqual(tabs.getTabs().map((t) => t.title), ["c", "a", "b"]);
		tabs.closeOtherTabs(b.id);
		assert.deepEqual(tabs.getTabs().map((t) => t.title), ["c", "b"]);
		assert.equal(tabs.getActiveTabId(), b.id);
		const saved = tabs.serializeSession();
		const restored = new TabManager();
		restored.restoreSession(saved.tabs, saved.activeTabIndex);
		assert.equal(restored.getTabs()[0].pinned, true);
		assert.equal(restored.getActiveTab()?.title, "b");
		assert.ok(a);
	});
	it("activates a surviving tab when the active one is closed to the right", () => {
		const tabs = new TabManager();
		const first = tabs.createTab("https://a.test/");
		tabs.createTab("https://b.test/");
		tabs.closeTabsToRight(first.id);
		assert.equal(tabs.getActiveTabId(), first.id);
	});
});

describe("page helper", () => {
	const press = (key: string, mods: Partial<KeyboardEvent> = {}) =>
		matchShortcut({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods }, false);
	it("maps shortcuts", () => {
		assert.equal(press("t", { ctrlKey: true }), "new-tab");
		assert.equal(press("T", { ctrlKey: true, shiftKey: true }), "reopen-tab");
		assert.equal(press("Tab", { ctrlKey: true, shiftKey: true }), "previous-tab");
		assert.equal(press("t"), null);
		assert.equal(press("c", { ctrlKey: true }), null);
		assert.equal(press("constructor", { ctrlKey: true }), null);
	});
	it("is valid, self-contained JavaScript", () => {
		assert.doesNotThrow(() => new Function(buildGuestScript("token:", false)));
	});
	it("rejects forged or malformed messages", () => {
		const open = (url: string) => "t:" + JSON.stringify({ type: "open", url, newTab: true });
		assert.deepEqual(parseGuestMessage(open("https://a.test/"), "t:"), { type: "open", url: "https://a.test/", newTab: true });
		for (const raw of [open("javascript:alert(1)"), "x:{}", "t:{", "t:null", 't:{"type":"shortcut","name":"rm"}']) {
			assert.equal(parseGuestMessage(raw, "t:"), null, raw);
		}
	});
});

describe("previews and reloads", () => {
	it("escapes Markdown and drops unsafe links", () => {
		const html = markdownToHtml('# Hi <script>alert(1)</script>\n\n[x](javascript:alert(1)) [ok](a.html) "q"', 'a"b', "C:\\d");
		assert.ok(!html.includes("<script>"));
		assert.ok(!html.includes('href="javascript'));
		assert.ok(html.includes('<a href="a.html">ok</a>'));
		assert.ok(html.includes("<title>a&quot;b</title>"));
	});
	it("reloads for page assets only", () => {
		assert.equal(shouldReload("css/site.css", "index.html"), true);
		assert.equal(shouldReload("index.html", "index.html"), true);
		assert.equal(shouldReload("data.json", "index.html"), false);
		assert.equal(shouldReload("notes/today.md", "index.html"), false);
		assert.equal(shouldReload("node_modules/a/b.js", "index.html"), false);
		assert.equal(shouldReload("other.html", "note.md"), false);
	});
	it("ranks suggestions by match, bookmark first", () => {
		const history = [{ id: "1", url: "https://docs.test/a", title: "Docs", visitedAt: 1 }];
		const bookmarks = [{ id: "2", url: "https://x.test/docs", title: "Docs too", folder: "", createdAt: 1 }];
		assert.deepEqual(rankSuggestions("docs", bookmarks, history).map((s) => s.icon), ["star", "history"]);
		assert.deepEqual(rankSuggestions("docs zebra", bookmarks, history), []);
	});
});

it("permissions: harmless ones pass, unknown ones fail, the rest ask once per site", async () => {
	const asked: string[] = [];
	const policy = new PermissionPolicy(({ origin, action }) => {
		asked.push(`${origin} ${action}`);
		return Promise.resolve(origin === "https://good.test");
	});
	assert.equal(await policy.decide("fullscreen", "https://a.test/", []), true);
	for (const name of ["notifications", "midi", "openExternal", "display-capture"]) {
		assert.equal(await policy.decide(name, "https://good.test/", []), false, name);
	}
	assert.deepEqual(asked, []);
	assert.equal(await policy.decide("media", "https://good.test/x", ["audio"]), true);
	assert.equal(await policy.decide("media", "https://good.test/y", ["audio"]), true);
	assert.equal(await policy.decide("media", "https://bad.test/", ["audio"]), false);
	assert.deepEqual(asked, ["https://good.test use your microphone", "https://bad.test use your microphone"]);
	await policy.decide("media", "https://good.test/", ["audio", "video"]);
	assert.equal(asked.length, 3);
	policy.reset();
	await policy.decide("media", "https://good.test/", ["audio"]);
	assert.equal(asked.length, 4);
	assert.equal(permissionOrigin("file:///C:/a.html"), "This local page");
});

// Bundles the TypeScript unit tests with a stubbed "obsidian" module and runs them in Node.
import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import esbuild from "esbuild";

const outfile = "tests/.unit.cjs";
await esbuild.build({
	entryPoints: ["tests/unit.test.ts"],
	outfile,
	bundle: true,
	platform: "node",
	format: "cjs",
	alias: { obsidian: "./tests/obsidian-stub.ts" },
	logLevel: "warning",
});
const { status } = spawnSync(process.execPath, ["--test", outfile], { stdio: "inherit" });
rmSync(outfile, { force: true });
process.exit(status ?? 1);

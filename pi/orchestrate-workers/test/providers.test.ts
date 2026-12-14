import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { buildCommand, loadModels } from "../src/providers.ts";
import type { ModelMap, WorkerSpec } from "../src/types.ts";

const defaults: ModelMap = {
	claude: { light: { model: "haiku" }, standard: { model: "sonnet" }, deep: { model: "opus" } },
	codex: { light: { effort: "low" }, standard: { effort: "medium" }, deep: { effort: "high" } },
	pi: { light: { effort: "low" }, standard: { effort: "medium" }, deep: { effort: "high" } },
};

function command(spec: Partial<WorkerSpec> = {}, models = defaults) {
	const built = buildCommand({
		task: "inspect", provider: "codex", tier: "standard", role: "read",
		brief: "Read the report\nand summarize it.", cwd: ".", own: [], ...spec,
	}, { outDir: "/out", id: "w1", models });
	assert.ok(built.args.every((arg) => !/dangerously-bypass|danger-full-access/.test(arg)));
	return built;
}

test("builds Codex read and write commands with the configured model and effort", () => {
	const read = command();
	assert.equal(read.cmd, "codex");
	assert.deepEqual(read.args, ["exec", "-s", "read-only", "-c", "model_reasoning_effort=medium",
		"--skip-git-repo-check", "--json", "-o", "/out/w1.md", "-"]);
	assert.equal(read.stdinFile, "/out/w1.brief");
	assert.equal(read.stdoutFile, "/out/w1.jsonl");
	assert.equal(read.reportPath, "/out/w1.md");
	const models = { ...defaults, codex: { ...defaults.codex, standard: { model: "gpt-6.2-sol", effort: "high" } } };
	const write = command({ role: "write" }, models);
	assert.deepEqual(write.args, ["exec", "-s", "workspace-write", "-m", "gpt-6.2-sol", "-c", "model_reasoning_effort=high",
		"--skip-git-repo-check", "--json", "-o", "/out/w1.md", "-"]);
	assert.equal(write.extractReport("ignored", "# Report\n"), "# Report\n");
	assert.equal(write.extractReport("ignored"), "");
});

test("builds Claude permission modes and extracts its JSON result", () => {
	const read = command({ provider: "claude", tier: "light" });
	assert.equal(read.cmd, "claude");
	assert.deepEqual(read.args, ["-p", "--model", "haiku", "--output-format", "json", "--permission-mode", "plan",
		"--allowedTools", "Read,Glob,Grep,Bash"]);
	assert.equal(read.stdinFile, "/out/w1.brief");
	assert.equal(read.stdoutFile, "/out/w1.json");
	const write = command({ provider: "claude", tier: "deep", role: "write" });
	assert.deepEqual(write.args, ["-p", "--model", "opus", "--output-format", "json", "--permission-mode", "acceptEdits",
		"--allowedTools", "Read,Edit,Write,Glob,Grep,Bash"]);
	assert.equal(write.extractReport('{"result":"the report"}'), "the report");
	assert.equal(write.extractReport('{"result":42}'), "");
	assert.equal(write.extractReport('{"result":'), "");
});

test("builds Pi prompts and extracts the latest assistant message from JSONL", () => {
	const read = command({ provider: "pi" });
	assert.equal(read.cmd, "pi");
	assert.equal(read.stdinFile, undefined);
	assert.deepEqual(read.args, ["--mode", "json", "-p", "--no-session", "--thinking", "medium",
		"--tools", "read,grep,find,ls", "Read the report\nand summarize it."]);
	const models = { ...defaults, pi: { ...defaults.pi, deep: { model: "provider/model", effort: "minimal" } } };
	const write = command({ provider: "pi", role: "write", tier: "deep", brief: "Write a report" }, models);
	assert.deepEqual(write.args, ["--mode", "json", "-p", "--no-session", "--model", "provider/model",
		"--thinking", "minimal", "Write a report"]);
	const message = (role: string, text: string) => JSON.stringify({
		type: "message_end", message: { role, content: [{ type: "thinking", thinking: "hidden" }, { type: "text", text }] },
	});
	assert.equal(read.extractReport([
		message("assistant", "previous"), "not JSON", "null", '{"type":"message_end","message":null}',
		message("assistant", "final\nreport"), message("toolResult", "tool"), "{",
	].join("\n")), "final\nreport");
	assert.equal(read.extractReport(`${message("toolResult", "tool")}\n${message("assistant", "no newline")}`), "no newline");
	assert.equal(read.extractReport("bad line\nnull"), "");
});

test("loads defaults on missing or invalid files and merges valid settings fields", (t) => {
	const dir = mkdtempSync(join(tmpdir(), "worker-models-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const paths = { settingsPath: join(dir, "settings.json"), codexModelsPath: join(dir, "models.json") };
	assert.deepEqual(loadModels(paths), defaults);
	writeFileSync(paths.settingsPath, "invalid");
	writeFileSync(paths.codexModelsPath, '{"models":42}');
	assert.deepEqual(loadModels(paths), defaults);
	writeFileSync(paths.settingsPath, JSON.stringify({
		claude: { standard: { model: "sonnet-custom" }, light: null },
		codex: { deep: { effort: "max" }, standard: { effort: false } },
		pi: { light: { model: "provider/light", effort: "minimal" }, deep: { model: [] } },
	}));
	const models = loadModels(paths);
	assert.deepEqual(models, {
		claude: { ...defaults.claude, standard: { model: "sonnet-custom" } },
		codex: { ...defaults.codex, deep: { effort: "max" } },
		pi: { ...defaults.pi, light: { model: "provider/light", effort: "minimal" } },
	});
});

test("selects visible Codex slugs by family, numeric version and priority", (t) => {
	const dir = mkdtempSync(join(tmpdir(), "worker-cache-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const paths = { settingsPath: join(dir, "settings.json"), codexModelsPath: join(dir, "models.json") };
	const entries = [
		{ slug: "gpt-6.2-luna", visibility: "list", priority: 1 },
		{ slug: "gpt-6.10-luna-old", visibility: "list", priority: 3 },
		{ slug: "gpt-6.10-luna", visibility: "list", priority: 2 },
		{ slug: "gpt-7-luna", visibility: "hide" },
		{ slug: "gpt-8-lunatic", visibility: "list" },
		{ slug: "gpt-6.2-terra", visibility: "list" },
		{ slug: "gpt-6.2-sol", visibility: "list" },
		null,
	];
	writeFileSync(paths.codexModelsPath, JSON.stringify({ models: entries }));
	const models = loadModels(paths);
	assert.deepEqual(models.codex, {
		light: { model: "gpt-6.10-luna", effort: "low" }, standard: { model: "gpt-6.2-sol", effort: "medium" },
		deep: { effort: "high" },
	});
	assert.ok(command({ tier: "light", visual: true }, models).args.includes("gpt-6.2-terra"));
	assert.ok(command({ tier: "standard", visual: true }, models).args.includes("gpt-6.2-sol"));
	writeFileSync(paths.codexModelsPath, JSON.stringify(entries.filter((entry) => entry?.slug !== "gpt-6.2-terra")));
	assert.ok(!command({ tier: "light", visual: true }, loadModels(paths)).args.includes("-m"));
	writeFileSync(paths.settingsPath, JSON.stringify({ codex: { light: { model: "custom-light" } } }));
	assert.ok(command({ tier: "light", visual: true }, loadModels(paths)).args.includes("custom-light"));
});

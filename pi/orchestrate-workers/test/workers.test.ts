import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { TestContext } from "node:test";
import { loadModels } from "../src/providers.ts";
import { WorkerManager } from "../src/workers.ts";
import type { SpawnFn } from "../src/workers.ts";
import type { WorkerInfo, WorkerSpec } from "../src/types.ts";

const spec: WorkerSpec = {
	task: "first task", provider: "codex", tier: "light", role: "read",
	brief: "Read the file\nand report back.", cwd: process.cwd(), own: [],
};

function tempDir(t: TestContext) {
	const dir = mkdtempSync(join(tmpdir(), "worker-manager-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	return dir;
}

function modelsFor(outDir: string) {
	return loadModels({ settingsPath: join(outDir, "settings.json"), codexModelsPath: join(outDir, "models.json") });
}

class FakeChild extends EventEmitter {
	pid: number;

	constructor(pid: number) {
		super();
		this.pid = pid;
	}
}

function setup(t: TestContext, cap?: 3 | 5) {
	const outDir = tempDir(t);
	const children: FakeChild[] = [];
	const launches: Parameters<SpawnFn>[] = [];
	const finished: WorkerInfo[] = [];
	const spawnFn: SpawnFn = (...launch) => {
		launches.push(launch);
		const child = new FakeChild(100_000 + children.length);
		children.push(child);
		return child as unknown as ChildProcess;
	};
	const manager = new WorkerManager({ outDir, cap, models: modelsFor(outDir), spawnFn, onFinish: (worker) => finished.push(worker) });
	return { manager, outDir, children, launches, finished };
}

test("enforces the default cap and frees a slot on close", (t) => {
	const { manager, children, launches, outDir, finished } = setup(t);
	assert.equal(manager.getCap(), 3);
	const workers = Array.from({ length: 3 }, () => manager.spawn(spec));
	assert.deepEqual(workers.map((worker) => worker.id), ["w1", "w2", "w3"]);
	assert.throws(() => manager.spawn(spec), { message: "slot cap reached (3 live)" });
	assert.equal(manager.get("w1"), workers[0]);
	assert.equal(workers[0].pid, children[0].pid);
	assert.equal(readFileSync(join(outDir, "w1.brief"), "utf8"), spec.brief);
	const [cmd, , options] = launches[0];
	assert.equal(cmd, "codex");
	assert.equal(options.cwd, spec.cwd);
	assert.equal(options.detached, true);
	assert.equal(Reflect.get(options, "shell"), false);
	assert.equal(options.stdio.length, 3);
	assert.equal(typeof options.stdio[0], "number");
	assert.equal(typeof options.stdio[1], "number");
	assert.equal(options.stdio[1], options.stdio[2]);
	writeFileSync(workers[0].reportPath, "codex report\n");
	children[0].emit("close", 0);
	assert.equal(workers[0].state, "done");
	assert.equal(workers[0].exitCode, 0);
	assert.ok(workers[0].endedAt! >= workers[0].startedAt);
	assert.equal(workers[0].report, "codex report");
	assert.deepEqual(finished, [workers[0]]);
	assert.equal(manager.spawn(spec).id, "w4");
	assert.equal(manager.list().length, 4);
});

test("creates private worker files and rejects pre-existing file paths", (t) => {
	const { manager, outDir } = setup(t);
	manager.spawn(spec);
	for (const name of ["w1.brief", "w1.jsonl", "w1.md"]) {
		assert.equal(statSync(join(outDir, name)).mode & 0o777, 0o600);
	}
	for (const suffix of ["brief", "jsonl", "md"]) {
		const { manager, outDir, launches } = setup(t);
		const target = join(outDir, "untouched");
		writeFileSync(target, "original");
		symlinkSync(target, join(outDir, `w1.${suffix}`));
		assert.throws(() => manager.spawn(spec), { code: "EEXIST" });
		assert.equal(readFileSync(target, "utf8"), "original");
		assert.deepEqual(launches, []);
	}
});

test("passes only shared and provider-specific environment variables", (t) => {
	const shared = ["PATH", "HOME", "USER", "LOGNAME", "SHELL", "TMPDIR", "LANG", "LC_TEST", "TERM", "XDG_TEST"];
	const specific = { codex: ["CODEX_TEST"], claude: ["CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CONFIG_DIR"], pi: ["PI_TEST"] };
	const dropped = ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "CLAUDE_OTHER", "WORKER_TEST_SECRET"];
	const keys = [...shared, ...Object.values(specific).flat(), ...dropped];
	const prior = keys.map((key) => process.env[key]);
	const { manager, launches } = setup(t);
	t.after(() => keys.forEach((key, i) => {
		const value = prior[i];
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}));
	for (const key of keys) process.env[key] = "test-value";
	for (const provider of ["codex", "claude", "pi"] as const) {
		manager.spawn({ ...spec, provider });
		const env = launches.at(-1)![2].env!;
		const allowed = [...shared, ...specific[provider]];
		for (const key of keys) assert.equal(env[key], allowed.includes(key) ? "test-value" : undefined, key);
		assert.ok(Object.keys(env).every((key) => allowed.includes(key) ||
			/^(LC_|XDG_)/.test(key) || (provider !== "claude" && key.startsWith(`${provider.toUpperCase()}_`))));
	}
});

test("reads bounded heads for Codex and Claude and a bounded tail for Pi", (t) => {
	const { manager, children } = setup(t);
	const limit = 1024 * 1024;
	const piEvent = JSON.stringify({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text: "pi report" }] } });
	const outputs = [
		["codex", `${" ".repeat(limit - 4)}headignored`, "head"],
		["claude", '{"result":"head"}'.padEnd(limit) + "ignored", "head"],
		["pi", `${" ".repeat(limit)}\n${piEvent}`, "pi report"],
		["pi", `${piEvent}\n${" ".repeat(limit)}`, "worker produced no report"],
	] as const;
	for (const [provider, output, expected] of outputs) {
		const worker = manager.spawn({ ...spec, provider });
		writeFileSync(worker.reportPath, output);
		children.at(-1)!.emit("close", 0);
		assert.equal(worker.report, expected);
	}
});

test("trims stored reports and fails zero exits with blank, missing or symlinked reports", (t) => {
	const { manager, children, outDir } = setup(t);
	const long = manager.spawn(spec);
	writeFileSync(long.reportPath, `  ${"x".repeat(12_001)}  `);
	children[0].emit("close", 0);
	assert.equal(long.report, "x".repeat(12_000));
	for (const kind of ["blank", "missing", "symlink"]) {
		const worker = manager.spawn(spec);
		if (kind === "blank") writeFileSync(worker.reportPath, " \n");
		else rmSync(worker.reportPath);
		if (kind === "symlink") {
			const target = join(outDir, "other.txt");
			writeFileSync(target, "private text");
			symlinkSync(target, worker.reportPath);
		}
		children.at(-1)!.emit("close", 0);
		assert.equal(worker.state, "failed");
		assert.equal(worker.exitCode, 0);
		assert.equal(worker.report, "worker produced no report");
	}
});

test("keeps live workers and evicts the oldest completion beyond 50 finished workers", (t) => {
	const { manager, children } = setup(t);
	const live = manager.spawn(spec);
	const first = manager.spawn(spec);
	const second = manager.spawn(spec);
	children[2].emit("close", 1);
	children[1].emit("close", 1);
	for (let i = 0; i < 49; i++) {
		manager.spawn(spec);
		children.at(-1)!.emit("close", 1);
	}
	assert.equal(manager.list().length, 51);
	assert.equal(manager.get(live.id), live);
	assert.equal(manager.get(first.id), first);
	assert.equal(manager.get(second.id), undefined);
});

test("supports a cap of five and validates changes to the cap", (t) => {
	const { manager, children } = setup(t, 5);
	assert.equal(manager.getCap(), 5);
	for (let i = 0; i < 5; i++) manager.spawn(spec);
	assert.throws(() => manager.spawn(spec), { message: "slot cap reached (5 live)" });
	assert.throws(() => manager.setCap(4 as 3), /slot cap must be 3 or 5/);
	assert.equal(manager.getCap(), 5);
	manager.setCap(3);
	for (const child of children.slice(0, 2)) child.emit("close", 0);
	assert.throws(() => manager.spawn(spec), { message: "slot cap reached (3 live)" });
	manager.setCap(5);
	assert.equal(manager.spawn(spec).id, "w6");
});

test("waits for selected workers, times out, and handles spawn errors once", async (t) => {
	const { manager, children, finished, launches } = setup(t);
	const first = manager.spawn({ ...spec, provider: "pi" });
	const second = manager.spawn(spec);
	assert.equal(launches[0][2].stdio[0], "ignore");
	assert.deepEqual(await manager.wait(["missing"], 100), { workers: [], allFinished: true });
	const waitForFirst = manager.wait([first.id], 1_000);
	const waitForAll = manager.wait(undefined, 1_000);
	writeFileSync(first.reportPath, '{"type":"message_end","message":{"role":"assistant","content":[{"type":"text","text":"pi report"}]}}');
	children[0].emit("close", 2);
	assert.deepEqual(await waitForFirst, { workers: [first], allFinished: true });
	assert.equal(first.state, "failed");
	assert.equal(first.exitCode, 2);
	assert.equal(first.report, "pi report");
	assert.deepEqual(await manager.wait(undefined, 5), { workers: [first, second], allFinished: false });
	children[1].emit("error", new Error("executable missing"));
	children[1].emit("close", null);
	assert.deepEqual(await waitForAll, { workers: [first, second], allFinished: true });
	assert.equal(second.state, "failed");
	assert.equal(second.exitCode, null);
	assert.deepEqual(finished, [first, second]);
});

test("kill holds the slot and defers completion until close", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const signals = t.mock.method(process, "kill", () => true);
	const { manager, children, finished } = setup(t);
	const [worker] = Array.from({ length: 3 }, () => manager.spawn(spec));
	const waiting = manager.wait([worker.id], 10_000);
	assert.equal(manager.kill("missing"), false);
	assert.equal(manager.kill(worker.id), true);
	assert.equal(manager.kill(worker.id), false);
	children[0].emit("error", new Error("signal error"));
	assert.equal(worker.state, "running");
	assert.equal(worker.endedAt, undefined);
	assert.deepEqual(finished, []);
	assert.throws(() => manager.spawn(spec), /slot cap reached/);
	assert.deepEqual(signals.mock.calls.map((call) => call.arguments), [[-children[0].pid, "SIGTERM"]]);
	t.mock.timers.tick(4_999);
	assert.equal(signals.mock.callCount(), 1);
	children[0].emit("close", null);
	assert.deepEqual(await waiting, { workers: [worker], allFinished: true });
	assert.equal(worker.state, "killed");
	assert.ok(worker.endedAt! >= worker.startedAt);
	assert.equal(manager.spawn(spec).state, "running");
	t.mock.timers.tick(1);
	assert.deepEqual(signals.mock.calls.map((call) => call.arguments), [
		[-children[0].pid, "SIGTERM"], [-children[0].pid, 0], [-children[0].pid, "SIGKILL"],
	]);
	assert.deepEqual(finished, [worker]);
});

test("kill falls back seven seconds after SIGKILL if close never arrives", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const signals = t.mock.method(process, "kill", () => true);
	const { manager, children, finished } = setup(t);
	const worker = manager.spawn(spec);
	const waiting = manager.wait([worker.id], 13_000);
	assert.equal(manager.kill(worker.id), true);
	t.mock.timers.tick(5_000);
	assert.deepEqual(signals.mock.calls.map((call) => call.arguments), [
		[-children[0].pid, "SIGTERM"], [-children[0].pid, "SIGKILL"],
	]);
	t.mock.timers.tick(6_999);
	assert.equal(worker.state, "running");
	assert.deepEqual(finished, []);
	t.mock.timers.tick(1);
	assert.deepEqual(await waiting, { workers: [worker], allFinished: true });
	assert.equal(worker.state, "killed");
	children[0].emit("close", null);
	assert.deepEqual(finished, [worker]);
});

test("killAll skips finished workers and cancels escalation for exited groups", (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const signals = t.mock.method(process, "kill", (_pid: number, signal?: NodeJS.Signals | number) => {
		if (signal === 0) throw Object.assign(new Error("group exited"), { code: "ESRCH" });
		return true;
	});
	const { manager, children, finished } = setup(t);
	const workers = Array.from({ length: 3 }, () => manager.spawn(spec));
	writeFileSync(workers[0].reportPath, "done");
	children[0].emit("close", 0);
	manager.killAll();
	manager.killAll();
	children[1].emit("close", null);
	children[2].emit("close", null);
	t.mock.timers.tick(5_000);
	assert.deepEqual(workers.map((worker) => worker.state), ["done", "killed", "killed"]);
	assert.deepEqual(finished, workers);
	assert.deepEqual(signals.mock.calls.map((call) => call.arguments), [
		[-children[1].pid, "SIGTERM"], [-children[2].pid, "SIGTERM"], [-children[1].pid, 0], [-children[2].pid, 0],
	]);
});

test("runs a real child with a brief on stdin and a JSON report on stdout", async (t) => {
	const outDir = tempDir(t);
	const spawnFn: SpawnFn = (_cmd, _args, options) => spawn("sh", ["-c",
		'IFS= read -r line && [ "$line" = "Read the file" ] && echo \'{"result":"shell report"}\'',
	], options);
	const manager = new WorkerManager({ outDir, models: modelsFor(outDir), spawnFn });
	const worker = manager.spawn({ ...spec, provider: "claude" });
	assert.deepEqual(await manager.wait(undefined, 2_000), { workers: [worker], allFinished: true });
	assert.equal(worker.state, "done");
	assert.equal(worker.report, "shell report");
});

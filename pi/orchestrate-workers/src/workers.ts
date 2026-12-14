import { spawn as spawnChild } from "node:child_process";
import { closeSync, constants, fstatSync, mkdirSync, openSync, readSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { buildCommand, loadModels } from "./providers.ts";
import type { ModelMap, WorkerInfo, WorkerSpec } from "./types.ts";

export type SpawnFn = (cmd: string, args: string[], opts: { cwd: string; stdio: any[]; detached?: boolean; env?: NodeJS.ProcessEnv }) => import("node:child_process").ChildProcess;

const outputLimit = 1024 * 1024;
const finishedLimit = 50;
const baseEnv = new Set(["PATH", "HOME", "USER", "LOGNAME", "SHELL", "TMPDIR", "LANG", "TERM"]);
const readFlags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;

function workerEnv(provider: WorkerSpec["provider"]): NodeJS.ProcessEnv {
	return Object.fromEntries(Object.entries(process.env).filter(([name, value]) => {
		if (value === undefined) return false;
		if (baseEnv.has(name) || name.startsWith("LC_") || name.startsWith("XDG_")) return true;
		if (provider === "claude") return name === "CLAUDE_CODE_OAUTH_TOKEN" || name === "CLAUDE_CONFIG_DIR";
		return name.startsWith(provider === "codex" ? "CODEX_" : "PI_");
	}));
}

function readOutput(path: string, tail = false): string | undefined {
	let fd: number | undefined;
	try {
		fd = openSync(path, readFlags);
		const stat = fstatSync(fd);
		if (!stat.isFile()) return undefined;
		const buffer = Buffer.allocUnsafe(Math.min(stat.size, outputLimit));
		const start = tail ? stat.size - buffer.length : 0;
		let bytes = 0;
		while (bytes < buffer.length) {
			const read = readSync(fd, buffer, bytes, buffer.length - bytes, start + bytes);
			if (read === 0) break;
			bytes += read;
		}
		return buffer.toString("utf8", 0, bytes);
	} catch {
		return undefined;
	} finally {
		if (fd !== undefined) closeSync(fd);
	}
}

function signalGroup(pid: number, signal: NodeJS.Signals | 0): boolean {
	try {
		process.kill(-pid, signal);
		return true;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ESRCH") return false;
		throw error;
	}
}

export class WorkerManager {
	#outDir: string;
	#cap: 3 | 5 = 3;
	#models: ModelMap;
	#spawnFn: SpawnFn;
	#onFinish?: (w: WorkerInfo) => void;
	#nextId = 1;
	#workers = new Map<string, WorkerInfo>();
	#finished = new Set<string>();
	#waiters = new Set<() => void>();
	#kills = new Map<string, { timer: ReturnType<typeof setTimeout>; escalated: boolean }>();

	constructor(opts: { outDir: string; cap?: 3 | 5; models?: ModelMap; spawnFn?: SpawnFn; onFinish?: (w: WorkerInfo) => void }) {
		this.#outDir = resolve(opts.outDir);
		this.setCap(opts.cap ?? 3);
		this.#models = opts.models ?? loadModels();
		this.#spawnFn = opts.spawnFn ?? spawnChild;
		this.#onFinish = opts.onFinish;
	}

	setCap(n: 3 | 5): void {
		if (n !== 3 && n !== 5) throw new Error("slot cap must be 3 or 5");
		this.#cap = n;
	}

	getCap(): number {
		return this.#cap;
	}

	spawn(spec: WorkerSpec): WorkerInfo {
		const live = this.list().filter((worker) => worker.state === "running").length;
		if (live >= this.#cap) throw new Error(`slot cap reached (${live} live)`);
		const id = `w${this.#nextId++}`;
		const command = buildCommand(spec, { outDir: this.#outDir, id, models: this.#models });
		mkdirSync(this.#outDir, { recursive: true });
		const startedAt = Date.now();
		let stdin: number | "ignore" = "ignore";
		let stdout: number | undefined;
		let child: ReturnType<SpawnFn>;
		try {
			if (command.stdinFile) {
				writeFileSync(command.stdinFile, spec.brief, { flag: "wx", mode: 0o600 });
				stdin = openSync(command.stdinFile, readFlags);
			}
			stdout = openSync(command.stdoutFile, "wx", 0o600);
			if (command.reportPath !== command.stdoutFile) {
				closeSync(openSync(command.reportPath, "wx", 0o600));
			}
			const options = { cwd: spec.cwd, shell: false, detached: true, stdio: [stdin, stdout, stdout], env: workerEnv(spec.provider) };
			child = this.#spawnFn(command.cmd, command.args, options);
		} finally {
			if (stdin !== "ignore") closeSync(stdin);
			if (stdout !== undefined) closeSync(stdout);
		}
		const worker: WorkerInfo = {
			id, task: spec.task, provider: spec.provider, tier: spec.tier, role: spec.role,
			state: "running", pid: child.pid, startedAt, reportPath: command.reportPath,
		};
		this.#workers.set(id, worker);
		child.on("error", () => {
			if (worker.state !== "running" || this.#kills.has(id)) return;
			this.#finish(worker, "failed", null);
		});
		child.once("close", (code: number | null) => {
			if (worker.state !== "running") return;
			const kill = this.#kills.get(id);
			if (kill) {
				// The group can outlive its leader if a descendant ignores SIGTERM.
				if (kill.escalated || !worker.pid || !signalGroup(worker.pid, 0)) {
					clearTimeout(kill.timer);
					this.#kills.delete(id);
				}
				this.#finish(worker, "killed", null);
				return;
			}
			const stdoutText = readOutput(command.stdoutFile, spec.provider === "pi") ?? "";
			const reportFileText = command.reportPath === command.stdoutFile ? undefined : readOutput(command.reportPath);
			worker.report = command.extractReport(stdoutText, reportFileText).trim().slice(0, 12_000);
			const done = code === 0 && worker.report.length > 0;
			if (code === 0 && !done) worker.report = "worker produced no report";
			this.#finish(worker, done ? "done" : "failed", code);
		});
		return worker;
	}

	list(): WorkerInfo[] {
		return [...this.#workers.values()];
	}

	get(id: string): WorkerInfo | undefined {
		return this.#workers.get(id);
	}

	wait(ids: string[] | undefined, timeoutMs: number): Promise<{ workers: WorkerInfo[]; allFinished: boolean }> {
		const selected = () => ids === undefined ? this.list() : ids.flatMap((id) => this.get(id) ?? []);
		const running = (worker: WorkerInfo) => worker.state === "running";
		const workers = selected();
		if (!workers.some(running)) return Promise.resolve({ workers, allFinished: true });
		return new Promise((resolve) => {
			const finish = (workers: WorkerInfo[], allFinished: boolean) => {
				clearTimeout(timer);
				this.#waiters.delete(check);
				resolve({ workers, allFinished });
			};
			const check = () => {
				const current = selected();
				if (!current.some(running)) finish(current, true);
			};
			const timer = setTimeout(() => finish(selected(), false), timeoutMs);
			this.#waiters.add(check);
		});
	}

	kill(id: string): boolean {
		const worker = this.get(id);
		if (!worker || worker.state !== "running" || this.#kills.has(id)) return false;
		const pid = worker.pid;
		const groupPid = pid && signalGroup(pid, "SIGTERM") ? pid : undefined;
		const timer = setTimeout(() => {
			if (groupPid) signalGroup(groupPid, "SIGKILL");
			const active = this.get(id);
			if (active?.state !== "running") {
				this.#kills.delete(id);
				return;
			}
			const fallback = setTimeout(() => {
				this.#kills.delete(id);
				this.#finish(active, "killed", null);
			}, 7_000);
			this.#kills.set(id, { timer: fallback, escalated: true });
		}, 5_000);
		this.#kills.set(id, { timer, escalated: false });
		return true;
	}

	killAll(): void {
		for (const worker of this.list()) this.kill(worker.id);
	}

	#finish(worker: WorkerInfo, state: "done" | "failed" | "killed", exitCode: number | null): void {
		worker.state = state;
		worker.exitCode = exitCode;
		worker.endedAt = Date.now();
		this.#finished.add(worker.id);
		if (this.#finished.size > finishedLimit) {
			const oldest = this.#finished.values().next().value!;
			this.#finished.delete(oldest);
			this.#workers.delete(oldest);
		}
		for (const check of this.#waiters) check();
		this.#onFinish?.(worker);
	}
}

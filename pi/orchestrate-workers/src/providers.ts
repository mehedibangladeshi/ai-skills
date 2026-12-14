import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ModelMap, Provider, Tier, WorkerSpec } from "./types.ts";

export interface BuiltCommand {
	cmd: string;
	args: string[];
	stdinFile?: string;
	stdoutFile: string;
	reportPath: string;
	extractReport(stdoutText: string, reportFileText?: string): string;
}

const TIERS = {
	light: { claude: "haiku", codex: "luna", effort: "low" },
	standard: { claude: "sonnet", codex: "sol", effort: "medium" },
	deep: { claude: "opus", codex: "astra", effort: "high" },
};
const tiers: Tier[] = ["light", "standard", "deep"];
const providers: Provider[] = ["codex", "claude", "pi"];
const visualModels = new WeakMap<ModelMap, { model?: string; defaultLightModel?: string }>();

function parseJson(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
}

function readJson(path: string): unknown {
	try {
		return parseJson(readFileSync(path, "utf8"));
	} catch {
		return undefined;
	}
}

function record(value: unknown): Record<string, unknown> | undefined {
	if (value && typeof value === "object" && !Array.isArray(value)) {
		return value as Record<string, unknown>;
	}
}

function string(value: unknown): string | undefined {
	return typeof value === "string" && value.trim() ? value : undefined;
}

function version(slug: string): number[] {
	return /^gpt-(\d+(?:\.\d+)*)-/.exec(slug)?.[1].split(".").map(Number) ?? [];
}

function compareVersions(a: number[], b: number[]): number {
	for (let i = 0; i < Math.min(a.length, b.length); i++) {
		if (a[i] !== b[i]) return a[i] - b[i];
	}
	return a.length - b.length;
}

function codexModel(cache: unknown, family: string): string | undefined {
	const entries = record(cache)?.models ?? cache;
	if (!Array.isArray(entries)) return undefined;
	let best: { slug: string; version: number[]; priority: number } | undefined;
	for (const value of entries) {
		const entry = record(value);
		const slug = string(entry?.slug);
		if (!slug || entry?.visibility !== "list" || !slug.split("-").includes(family)) continue;
		const candidate = { slug, version: version(slug), priority: typeof entry.priority === "number" ? entry.priority : 999 };
		const order = best ? compareVersions(candidate.version, best.version) : 0;
		if (!best || order > 0 || (order === 0 && candidate.priority < best.priority)) best = candidate;
	}
	return best?.slug;
}

export function loadModels(opts?: { settingsPath?: string; codexModelsPath?: string }): ModelMap {
	const settings = record(readJson(opts?.settingsPath ?? join(homedir(), ".pi", "agent", "orchestrate-workers.json")));
	const cache = readJson(opts?.codexModelsPath ?? join(homedir(), ".codex", "models_cache.json"));
	const models = { codex: {}, claude: {}, pi: {} } as ModelMap;
	let lightOverride: string | undefined;
	for (const tier of tiers) {
		const defaults = TIERS[tier];
		const defaultModels = { codex: codexModel(cache, defaults.codex), claude: defaults.claude, pi: undefined };
		for (const provider of providers) {
			const override = record(record(settings?.[provider])?.[tier]);
			const modelOverride = string(override?.model);
			const model = modelOverride ?? defaultModels[provider];
			const effort = string(override?.effort) ?? (provider === "claude" ? undefined : defaults.effort);
			models[provider][tier] = {};
			if (model !== undefined) models[provider][tier].model = model;
			if (effort !== undefined) models[provider][tier].effort = effort;
			if (provider === "codex" && tier === "light") lightOverride = modelOverride;
		}
	}
	visualModels.set(models, {
		model: lightOverride ?? codexModel(cache, "terra"),
		defaultLightModel: models.codex.light.model,
	});
	return models;
}

function piReport(stdoutText: string): string {
	const lines = stdoutText.split("\n");
	for (let i = lines.length - 1; i >= 0; i--) {
		const event = record(parseJson(lines[i]));
		const message = record(event?.message);
		if (event?.type !== "message_end" || message?.role !== "assistant" || !Array.isArray(message.content)) continue;
		for (const value of message.content) {
			const part = record(value);
			if (part?.type === "text" && typeof part.text === "string") return part.text;
		}
		return "";
	}
	return "";
}

export function buildCommand(spec: WorkerSpec, ctx: { outDir: string; id: string; models: ModelMap }): BuiltCommand {
	const basePath = join(ctx.outDir, ctx.id);
	const { model, effort } = ctx.models[spec.provider][spec.tier];
	const write = spec.role === "write";
	const thinking = effort ?? TIERS[spec.tier].effort;
	const stdinFile = `${basePath}.brief`;
	const stdoutFile = `${basePath}.jsonl`;
	if (spec.provider === "codex") {
		const visual = spec.visual && spec.tier === "light" ? visualModels.get(ctx.models) : undefined;
		const slug = visual && model === visual.defaultLightModel ? visual.model : model;
		const reportPath = `${basePath}.md`;
		const args = ["exec", "-s", write ? "workspace-write" : "read-only"];
		if (slug) args.push("-m", slug);
		args.push("-c", `model_reasoning_effort=${thinking}`, "--skip-git-repo-check", "--json", "-o", reportPath, "-");
		return { cmd: "codex", args, stdinFile, stdoutFile, reportPath, extractReport: (_, reportFileText) => reportFileText ?? "" };
	}
	if (spec.provider === "claude") {
		const path = `${basePath}.json`;
		const args = ["-p", "--model", model ?? TIERS[spec.tier].claude, "--output-format", "json",
			"--permission-mode", write ? "acceptEdits" : "plan", "--allowedTools",
			write ? "Read,Edit,Write,Glob,Grep,Bash" : "Read,Glob,Grep,Bash"];
		return {
			cmd: "claude", args, stdinFile, stdoutFile: path, reportPath: path,
			extractReport: (stdoutText) => {
				const result = record(parseJson(stdoutText))?.result;
				return typeof result === "string" ? result : "";
			},
		};
	}
	const args = ["--mode", "json", "-p", "--no-session"];
	if (model) args.push("--model", model);
	args.push("--thinking", thinking);
	if (!write) args.push("--tools", "read,grep,find,ls");
	args.push(spec.brief);
	return { cmd: "pi", args, stdoutFile, reportPath: stdoutFile, extractReport: piReport };
}

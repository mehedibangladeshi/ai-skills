export type Provider = "codex" | "claude" | "pi";
export type Tier = "light" | "standard" | "deep";
export type Role = "read" | "write";

export interface WorkerSpec {
	task: string;
	provider: Provider;
	tier: Tier;
	role: Role;
	brief: string;
	cwd: string;
	own: string[];
	visual?: boolean;
}

export type WorkerState = "running" | "done" | "failed" | "killed";

export interface WorkerInfo {
	id: string;
	task: string;
	provider: Provider;
	tier: Tier;
	role: Role;
	state: WorkerState;
	pid?: number;
	exitCode?: number | null;
	startedAt: number;
	endedAt?: number;
	reportPath: string;
	report?: string;
	ownViolations?: string[];
}

export type ModelMap = Record<Provider, Record<Tier, { model?: string; effort?: string }>>;

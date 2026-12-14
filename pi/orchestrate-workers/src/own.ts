import { execFileSync } from "node:child_process";

const escapes: Record<string, string> = {
	a: "\x07", b: "\b", t: "\t", n: "\n", v: "\v", f: "\f", r: "\r",
};

function unquote(path: string): string {
	if (!path.startsWith('"')) return path;
	const parts = path.slice(1, -1).match(/[^\\]+|\\(?:[0-7]{3}|.)/g) ?? [];
	return Buffer.concat(parts.map((part) => {
		if (!part.startsWith("\\")) return Buffer.from(part);
		const escape = part.slice(1);
		return escape.length === 3
			? Buffer.from([parseInt(escape, 8)])
			: Buffer.from(escapes[escape] ?? escape);
	})).toString("utf8");
}

export function changedPaths(porcelain: string): string[] {
	return porcelain.split("\n").filter((line) => line.length > 3).flatMap((line) => {
		const status = line.slice(0, 2);
		const path = line.slice(3);
		const pair = /[RC]/.test(status) && /^("(?:[^"\\]|\\.)*"|.*?) -> (.+)$/.exec(path);
		if (!pair) return [unquote(path)];
		return status.includes("R") ? [unquote(pair[1]), unquote(pair[2])] : [unquote(pair[2])];
	});
}

export function ownViolations(before: string[], after: string[], own: string[]): string[] {
	const previous = new Set(before);
	const entries = own.filter(Boolean);
	return [...new Set(after)].filter((path) => !previous.has(path) && !entries.some((entry) => {
		const prefix = `${entry.replace(/\/+$/, "")}/`;
		return path === entry || path.startsWith(prefix);
	}));
}

export function gitPorcelain(cwd: string): string | null {
	try {
		return execFileSync("git", ["status", "--porcelain"], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
	} catch {
		return null;
	}
}

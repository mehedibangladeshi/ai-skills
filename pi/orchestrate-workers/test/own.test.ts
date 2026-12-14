import assert from "node:assert/strict";
import { test } from "node:test";
import { changedPaths, gitPorcelain, ownViolations } from "../src/own.ts";

test("changedPaths reads porcelain paths, including renames and Git quoting", () => {
	const porcelain = [
		" M plain file.ts",
		"?? untracked/",
		"?? literal -> arrow.ts",
		'R  "old -> path.ts" -> "new \\"quoted\\".ts"',
		"R  old.ts -> new.ts",
		'C  old.ts -> "line\\nbreak.ts"',
		'?? "caf\\303\\251.ts"',
		"",
	].join("\n");
	assert.deepEqual(changedPaths(porcelain), [
		"plain file.ts", "untracked/", "literal -> arrow.ts", "old -> path.ts", 'new "quoted".ts', "old.ts", "new.ts", "line\nbreak.ts", "café.ts",
	]);
	assert.deepEqual(ownViolations([], changedPaths("R  outside.ts -> src/new.ts\n"), ["src/"]), ["outside.ts"]);
	assert.deepEqual(changedPaths(""), []);
});

test("ownViolations skips baseline paths and matches files and directory boundaries", () => {
	const before = ["existing.ts", "removed.ts"];
	const after = ["existing.ts", "exact.ts", "src/inside.ts", "lib/nested/inside.ts", "new-dir/", "src-old/out.ts", "outside.ts"];
	assert.deepEqual(ownViolations(before, after, ["exact.ts", "src/", "lib", "new-dir"]), ["src-old/out.ts", "outside.ts"]);
	assert.deepEqual(ownViolations(before, after, []), after.slice(1));
	assert.deepEqual(ownViolations([], ["src"], ["src/"]), ["src"]);
});

test("gitPorcelain returns null if Git cannot read the directory", () => {
	assert.equal(gitPorcelain(import.meta.filename), null);
});

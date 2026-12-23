# Pi orchestrate-workers

Pi extension for `/orchestrate` that runs Codex, Claude or Pi workers in the background.
It returns worker status immediately and sends the worker REPORT to the host when complete.
It checks new or changed paths against each worker's Own paths and reports violations.

## Install

From a clone, run `pi install ./pi/orchestrate-workers`.

## Tools

| Name | Parameters | Returns |
|---|---|---|
| `spawn_worker` | `task`, `provider` (`codex\|claude\|pi`), `tier` (`light\|standard\|deep`), optional `role` (`read\|write`), `brief`, optional `own`, `cwd`, `visual` | Worker ID, provider/model, and slot occupancy |
| `wait_workers` | optional `ids`, optional `timeoutSeconds` (0–600, default 120) | Worker states, reports and whether all finished |
| `worker_status` | none | Worker states, elapsed times and Own violations |
| `kill_worker` | `id` | Whether a stop was requested |

`role: read` restricts Pi workers to read tools. `role: write` permits edits. `/worker-slots 3` or `/worker-slots 5` sets the cap; default is 3.

`cwd` defaults to the session directory. Relative paths resolve from that directory, and the resolved path must be the session directory or one of its descendants. A worker being stopped keeps its slot until the child closes or the kill timeout expires.

## Models

Defaults are loaded from the providers. Override models and effort in `~/.pi/agent/orchestrate-workers.json`:

```json
{
  "codex": { "standard": { "model": "gpt-6.2-sol", "effort": "medium" } },
  "claude": { "deep": { "model": "opus" } },
  "pi": { "light": { "model": "my-pi-model", "effort": "low" } }
}
```

## Completion and Own checks

The first completion opens a 300 ms window. The extension sends the accumulated REPORTs in one `orchestrate-worker` message and triggers one host turn. Each report has its own delimiters and the message labels the reports as untrusted data. The orchestrator should use `wait_workers` only when it must block.

Own checks compare snapshots of changed paths before and after a worker. Both paths in a rename are checked. Files already dirty at launch are skipped, so further edits to them are outside the check's coverage. Paths owned by write workers that ran at the same time are skipped, so a stray edit inside another writer's Own goes unnoticed. Other workers' edits outside their Own can still appear. The check never reverts files. Treat each `OUTSIDE-OWN` line as a verify finding. If either Git snapshot fails, the completion message includes `OWN-CHECK-UNAVAILABLE (git failed)`.

## Safety

- Codex workers use `read-only` for read roles and `workspace-write` for write roles.
- Claude workers use `plan` for read roles and `acceptEdits` for write roles.
- The extension does not use approval or sandbox bypass flags.
- Pi has no sandbox. Read-only access is enforced only by a tool restriction; keep security-surface tasks on Codex or Claude.
- Worker processes inherit only `PATH`, `HOME`, `USER`, `LOGNAME`, `SHELL`, `TMPDIR`, `LANG`, `LC_*`, `TERM`, `XDG_*` and provider-specific variables. Codex receives `CODEX_*`, Claude receives `CLAUDE_CODE_OAUTH_TOKEN` and `CLAUDE_CONFIG_DIR` when set, and Pi receives `PI_*`. `ANTHROPIC_API_KEY` is excluded.
- The `pi` provider passes the brief as a command-line argument, where it is visible in local process listings.

## Tests

Requires Node 22.6+ for type stripping. From this directory run `node --test test/`.

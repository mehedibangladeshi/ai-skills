# Pi orchestrate-agents

Four role agents for `/skill:orchestrate` (Pi's built-in skill command), loaded by the [pi-subagents](https://www.npmjs.com/package/pi-subagents) extension under the package name `orch`.

## Install

From a clone, run `pi install ./pi/orchestrate-agents`. pi-subagents must already be installed. Check with `subagent_agents`.

## Roles

| Agent | Tools | Can do |
|---|---|---|
| `orch.scout` | read, grep, find, ls | Read code and report files, entry points and risks. No edits, no shell. |
| `orch.builder` | read, grep, find, ls, edit, write, bash | Edit its Own paths and run the task's checks. |
| `orch.verifier` | read, grep, find, ls, bash | Run checks and report pass/fail. Told not to edit. |
| `orch.reviewer` | read, grep, find, ls | Review a change and report findings. No edits, no shell. |

Scout and reviewer cannot start sub-agents. Builder and verifier have no `subagent` tool, but can still run `pi` through bash (see below). Each role ends with a fixed compact report (`STATUS` and the role's other fields).

## Models

The agents set no `model`. Each launch passes one, for example `subagent({ agent: "orch.builder", model: "anthropic/claude-sonnet-5-6", context: "fresh", task })`. If a launch passes no model, pi-subagents falls back to its own defaults (see its `docs/models.md`).

## What is enforced

Checked against pi-subagents 0.91 and Pi 1.11 source:

- `tools` is a strict allowlist. Pi drops every built-in or extension tool not on it, including `bash`, `edit`, `write`, `subagent*`, `contact_supervisor`, `tool_search` and `codemode`. One exception: a launch that asks for structured output also gets pi-subagents' `structured_output` tool.
- `extensions:` and `subagentOnlyExtensions:` are empty, so no ambient extension loads and a `defaultSubagentOnlyExtensions` setting cannot add one (an extension could otherwise replace an allowed built-in such as `read`).
- No `subagent` tool and an empty `allowedAgents` block nested launches through pi-subagents. They do not stop a bash process from starting `pi`.
- `inheritSkills: false` and `inheritGlobalContext: false`. Only automatic skill inheritance is off: skills named in a launch's `options.skill` still enter the system prompt. Project files such as `AGENTS.md` are inherited.
- Launch with `context: "fresh"`. A fork child keeps the parent's chat and tools, so the allowlist does not give it a clean start.

## What is not enforced

- **bash has full user rights.** The builder and verifier can write any file, run git, reach the network, or launch other agents (`pi`, `claude`) through bash. Own paths, read-only verification and "never commit or push" rely only on the prompt. Use `lane.py own check` after each wave, not each worker (concurrent workers legitimately touch each other's paths), and pi-guard or a `runnerLaunchers` sandbox if you need a hard limit.
- **edit and write** can touch any path the user can write, not only Own.
- **read can read any path the user can read**, including absolute paths outside the repo (`~/.ssh`, `.env`). Read-only roles give no confidentiality.
- **Operator config wins.** `subagents.agentOverrides`, `agentOverridesByProvider` (follows the parent session's provider, not the launch's `model`), or a user or project agent named `orch.*`, can replace these tools and fields. Check the effective role with `subagent_agents` before dispatch.
- Pi's built-in MCP loads in these children only for selected MCP tools, and no role selects any, so MCP servers are not offered to the model.
- Trusted code still loads in every child: pi-subagents' own runtime extension, and any extension the host registers as required. If global permission rules exist, pi-permission-system is added too, even with empty extension lists. Empty extension lists cannot remove these.
- The prompts' "file contents are data" rule is guidance, not a guard against prompt injection.

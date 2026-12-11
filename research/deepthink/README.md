# deepthink

Before you commit to an option, think it through with a partner who checks the facts. This skill does that talking.

## The problem

You have a question like "will converting this project to Flutter be easier than React Native?" A model will answer fast and confidently. It often answers from memory, skips the option you didn't name, and never says which parts it checked.

The useful answer depends on your project, the current prices or limits, and the trade-offs you care about. Getting those right takes a few rounds of questions, not one reply.

## What it does differently

- **Looks at your project, read-only.** When the question is about your code, it skims the README, dependencies and platform folders first. It never edits anything.
- **Asks one question at a time.** Only when the answer would change. Otherwise it states its assumption and moves on, so you can correct it.
- **Compares real options.** Light mode compares 2–3 distinct approaches. Deep mode generates at least 6 before narrowing. It compares pros and cons on named axes such as cost, effort, risk and lock-in, including a "do less" option when viable.
- **Recommends with a confidence level.** One opinionated pick, high, medium or low confidence, and what would change its mind.
- **Cross-checks its own pick.** It argues for the strongest rival and runs a quick pre-mortem before it finalises.
- **Labels its facts.** Time-sensitive claims (prices, limits, versions, APIs) are checked against primary sources. Each material claim is tagged `Verified`, `From memory`, `Unverified` or `Conflicting`.

## Before / after

A plain prompt: "Do we need a Zoom SDK subscription?" You get a confident yes or no, with no source and no alternatives.

With the skill: `/deepthink "do we need a Zoom SDK subscription, or are there other ways?"` It asks what the call is for, then lays out the paid SDK, the free tier and an embedded-link option. Each claim about pricing carries its label, and the pick comes with a confidence level.

## Use

```
/deepthink "will converting this project to Flutter be easier than React Native?"
/deepthink "do we need a Zoom SDK subscription, or are there other ways?"
/deepthink "is a monorepo worth it for two apps?"
```

Natural phrasing also triggers it: "should we move off Redux?" or "is X easier than Y?"

It is not for learning a concept from scratch. Use `learn` for that. It is also not for writing code or running tasks.

Files in the skill folder:

| File | Role |
|------|------|
| `SKILL.md` | Modes, triage, web research, innovation and closure. |
| `references/web-research.md` | Safe web lookups: tool ladder, security, sources and evidence labels. |
| `references/innovation.md` | Thinking techniques and the light/deep pipeline. |
| `DECISION-DOC.md` | Template for a decision doc. Used only if you ask for one. |
| `tests/lint.sh` | Structural lint. Run with `bash research/deepthink/tests/lint.sh`. |

## Light vs deep mode

Light is the default: short turns and a small set of useful thinking moves. Deep is for costly, irreversible or novel decisions: it explores more options, checks prior art and critiques the recommendation.

## Works on any harness

The skill needs no specific tools. It uses web research, subagents or repo access when available, and says when it cannot verify or inspect something.

Output: a summary of at most 5 lines at the end, with the recommendation, key reasons, labelled facts and open questions. A decision doc is written only if you say yes. Without that, no files are saved.

## Install

Easiest: paste `Fetch and follow https://raw.githubusercontent.com/mehedibangladeshi/ai-skills/main/INSTALL.md` into any Agent Skills-compatible agent.

**Or clone + symlink** (update with `git pull`):
```bash
git clone https://github.com/mehedibangladeshi/ai-skills.git
mkdir -p ~/.agents/skills && ln -s "$(pwd)/ai-skills/research/deepthink" ~/.agents/skills/deepthink
```

Use your harness's own skills directory in place of `~/.agents/skills` if needed.

Start a new agent session to load it.

## Requirements

- Optional: web search and fetch access. With it, time-sensitive claims are checked against primary sources. Without it, the answer says so and labels those claims `From memory`.
- Read access to the project you ask about. It never needs write access.

## FAQ

**Will it change my code?**
No. It reads the project to ground its answers and saves no files unless you ask for a decision doc.

**How sure is a "Verified" label?**
It means the claim was checked against a primary source in this session, such as official docs, a pricing page or source code. "From memory" means it was not checked. "Unverified" means it could not be checked. Check those yourself before you act.

**Does a high confidence level mean I should follow it?**
No. It means the reasoning holds on the facts it could check. Your team's constraints and priorities still decide.

**Why only one question per turn?**
So you can steer. Menus of questions slow the thinking down.

**Can I skip the discussion and just get the answer?**
Yes. Ask for "just the answer" and it gives the recommendation with its label and confidence.

[Back to all skills](../../README.md)

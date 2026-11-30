# Decision doc: a saved record of one decision, written only after the user says yes.

## When
- Offer it at wrap-up ("Want this saved as a decision doc?"). Write it only after the user says yes, because unrequested files clutter the repo.

## Where
- Match the repo's existing convention for decision or notes docs (for example an existing `docs/decisions/` or `docs/adr/` folder). Look with `ls docs` or `find . -iname '*decision*'`.
- When no convention is obvious, propose a path and let the user confirm.
- Never overwrite an existing file. Pick a dated slug such as `2026-11-24-queue-choice.md`; if that path already exists, add a numeric suffix (`2026-11-24-queue-choice-2.md`, then `-3`, and so on), so history stays intact.

## Template
```markdown
# <Title: the decision in a few words>
Date: YYYY-MM-DD

## Question
<One sentence: what was being decided.>

## Context
<Project facts that mattered: constraints, scale, team, existing stack.>

## Options considered
| Option | Pros | Cons | Fit |
|---|---|---|---|

## Recommendation
<The pick.> Confidence: high | medium | low, because <reason>.

## Why
<The reasoning that tipped it.>

## Trade-offs accepted
<What the user gives up by choosing this.>

## Facts relied on
- <Fact> (Verified | From memory | Unverified) <source URL, date seen>

## Cross-checked against
<What was verified and what was not.>

## Open questions
<Unknowns that could change the answer.>

## Revisit when
<Trigger: a price change, scale threshold, new release, date.>
```

## After writing
- Show the saved path and a 3-line summary: the pick, the main reason, the biggest open risk. The user can then judge it without opening the file.

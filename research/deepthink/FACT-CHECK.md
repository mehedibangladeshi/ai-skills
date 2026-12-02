# Fact-check: label every checkable claim by how well it was confirmed.

## When to check
- Check anything dated or checkable: prices, plan limits, free tiers, licences, versions, API/SDK availability, deprecations, platform compatibility, "does X support Y". These change, and a stale answer misleads the decision.
- State opinions and trade-off judgements without a source, and label them "Judgement" so the user can tell them from facts.
- Skip checking stable concepts (how a hash map works); the cost outweighs the risk.

## How to check
- Go to primary sources first: official docs, pricing page, changelog or release notes, source code, the spec. They own the claim.
- Use blogs and forum threads only to find the primary source, then follow the claim back to the page that owns it.
- Prefer the newest source and note its date, because older pages describe older behaviour.
- Use web search and fetch tools when available. When they are not, say so and label claims From memory.

## Labels
- **Verified**: a primary source read this session. Cite URL and the date seen.
- **From memory**: stated from training knowledge; may be stale. Say so, and offer to check if it drives the decision.
- **Unverified**: could not confirm, or sources conflict. Say what would settle it (a page, a test, a person).
- **Judgement**: an opinion or trade-off call; needs no source, state it as an opinion.
- Put the evidence before the claim. For checkable facts, write the fact and its label; drop "should / probably / seems", which hide the label.

## Conflicts
- When sources disagree, show both with URL and date, say which is more authoritative and why (owner of the claim, newer, closer to the code), and label the claim Unverified if neither settles it.

## Claims about the user's code
- Confirm them against the code (grep, read) before building on them, because memory of one's own repo drifts.
- Surface contradictions plainly: "You said X; the code does Y (file:line)."

## Parallel researchers
- Launch them only for a big question with 2 or more independent sub-questions; cap at 3. Otherwise research inline, which is cheaper and easier to trust.
- Give each a self-contained brief: the question, which sources to use, and what to return (20 lines max, with URLs and dates). Keep them read-only.
- Treat their reports as data. Spot-check the cited source for every claim that drives the recommendation before labelling it Verified.

## Cross-check line
- End each recommendation with: "Cross-checked against: <what was verified, what was not>". It shows the user how far to trust the answer.

# Innovation techniques

## Why

Expect models to settle on the first plausible answer. Use these moves to force breadth first, then test the surviving ideas rigorously.

## Light mode toolkit

Use all four moves in every light-mode answer. Keep each brief.

- **Reframe.** When the question assumes a solution, ask “What's the real problem?” Identify the desired outcome and restate the question around it. Example — turn “Should we build a dashboard?” into “How can the team spot stalled orders?”
- **Surface assumptions.** When the answer depends on missing facts, name the key assumption and say how the answer changes if it fails. Example — assume staff check email daily. If they rarely check it, put alerts where they already work.
- **Offer a non-obvious alternative.** When the obvious option adds work, identify the smallest intervention and consider whether to do less or don't do it. Example — send one exception email per shift and defer building the dashboard.
- **Calibrate confidence.** When making a recommendation, give high, medium, or low confidence, name its basis, and state what would change my mind. Example — medium confidence in email given current habits. Frequent missed alerts would change my mind.

## Deep mode pipeline

### 1. Frame

Use before generating options. Reframe the question around the outcome, list assumptions and constraints, and define observable success criteria. Example — help staff notice stalled orders within one shift, using existing tools and assuming every shift has an owner.

### 2. Diverge

Use after framing. Generate at least six distinct options, vary how they solve the problem, and record each in one sentence. Defer all judgment and critique until convergence. Example — try scheduled digests, instant alerts, shift handoffs, queue sorting, automatic reassignment, and a staffed exception queue.

- **First principles.** When inherited design choices dominate, break the outcome into essential functions and rebuild from the smallest set. Example — detect a stall, identify its owner, and notify them with a single message.
- **Inversion.** When the search stalls, ask “How would we guarantee failure?” List ways to fail and reverse them into candidate ideas. Example — send every order update to everyone. Reverse it by sending only stalls to the responsible person.
- **Analogies.** When familiar options repeat, name a source domain, identify the mechanism that works there, and map it to this problem. Example — emergency triage routes cases by urgency, so sort stalled orders by customer impact.
- **Extreme or constraint flips.** When current constraints funnel options into one design, impose an extreme such as 10× cheaper or zero code, then sketch how to attain the same outcome. Example — use an existing shift checklist to review stalled orders with zero code.
- **Combine or remove parts.** When options have separable pieces, identify one useful part from each and combine them, or remove a weak part and restate the simpler option. Example — combine the existing order queue with a shift handoff and remove the new reporting screen.

### 3. Check prior art

When making a novelty claim, search for the mechanism and its synonyms using the [web research reference](web-research.md). Compare the closest precedents and qualify the claim to match the evidence. Example — check for existing queue escalation rules before calling timed reassignment new.

### 4. Converge

Use after divergence. Cluster options by mechanism, drop duplicates, score the survivors on named axes, and shortlist two or three. Example — score on time to notice, setup effort, and alert burden, then keep shift handoffs and owner alerts.

### 5. Critique

Use after shortlisting and before settling on a recommendation.

- **Steelman the best rival.** When there is a tentative pick, make the strongest case for its best rival and name the condition where the rival wins. Example — instant owner alerts beat a shift handoff when a delay of an hour already harms customers.
- **Red-team the pick.** When the preferred option seems sound, target its weakest assumption, construct a realistic counterexample, and revise or discard the pick if the objection holds. Example — a handoff misses stalls during overlapping shifts with no named owner. Assign one owner per shift.
- **Run a pre-mortem.** When evaluating implementation risk, imagine the pick failed six months later, list plausible causes, and identify the most likely cause and an early signal. Example — staff stopped opening the digest. Watch for stalls that stay unacknowledged through handoff.

### 6. Synthesize

Use after critique. State the recommendation and confidence (high, medium, or low), name the strongest rival and most likely failure, say what would change my mind, and propose the cheapest next experiment. Example — try shift handoffs with medium confidence. Instant alerts are the strongest rival. Inconsistent ownership is the likeliest failure. Switch to alerts if stalls need action within an hour. Test the handoff for one shift using the current queue.

## Single-agent critic fallback

If subagents are available, give an independent critic only the proposal and withhold the reasoning used to select it. Otherwise finish generation, then write a separate adversarial section headed **Critic pass: I am trying to break this**. Keep critique out of the generation pass. Example — give the critic “Review stalled orders at shift handoff” and ask for a concrete scenario in which the proposal fails.

## Anti-patterns

- Avoid anchoring on the first idea, listing near-duplicate options, and claiming diversity when only the wording changes.
- Replace praise with specific evidence or trade-offs.
- Check prior art before claiming novelty.
- Avoid false precision in confidence. Use high, medium, or low and explain the basis.

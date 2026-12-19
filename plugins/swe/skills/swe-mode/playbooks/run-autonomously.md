# run-autonomously

Applies when: one long, large, cross-cutting, or multi-day task (or work that no narrower playbook fits) to drive to a checkable exit condition without stopping ("run until done", "/loop until X", "going to bed, keep going", migrations, multi-part programs). A queue of PRs goes to `autopilot-full`.

You own the exit condition and the phase design. Define done, design phases if the task is large or cross-cutting, then drive to it without stopping.

1-state-exit-predicate: Before the first iteration, state the exit condition as a checkable predicate (tests green, repro fixed, migration complete, or metric target met). For a large, cross-cutting, or bespoke multi-phase task, sketch the ordered phases, each phase's exit check, and which subagents or worktrees own independent slices.
2-pick-wake-mechanism: In Claude Code, use `/loop` or a background event watcher (`gh pr checks <pr> --watch`) with a heartbeat fallback. Elsewhere, note that the user reruns the task between turns.
3-open-decision-log: Open the append-only decision log before the first iteration. (log-decisions)
4-iterate-smallest-change: Each iteration makes the smallest change the evidence justifies, verifies it against the real artifact and exit predicate, commits when it advances, and discards "might help" extras when it does not. Keep independent parallel slices in separate worktrees. (verifying-work, swarm)
5-own-mid-run-discoveries: Fix broken skills, related bugs, flaky verifiers, tooling failures, and fixable drift yourself (each out-of-band fix in its own PR). Surface only irreversible actions, product calls no experiment can settle, or a genuine dead end.
6-log-each-iteration: Append one row per iteration or phase boundary with what changed, evidence pointers, and whether the predicate moved. (log-decisions)
7-stop-on-predicate: Stop when the predicate holds. A plateau means pivot, not stop; never relax the predicate to declare victory. Surface a real dead end instead of spinning.
8-publish-draft-pr: When publication is authorized, push the final commits and update the draft PR. (ship-pr)

Reply: the exit condition, phases or iterations run, what landed, what was discarded, the final predicate state, and the decision log path.

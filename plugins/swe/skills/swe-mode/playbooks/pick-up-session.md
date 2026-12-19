# pick-up-session

Applies when: resuming or taking over a prior agent's in-flight work from a tracker issue, a decision log, a session transcript, a cloud session, or a pushed branch.

You own the resume point. Read the prior trail; do not redo it.

1-locate-prior-trail: Read the work's tracker issue and its comments first; with no tracker, read the pull request's comments, where the handoff posts its state. Then read the scratch decision log at `.agents/scratch/<branch-slug>/decisions.jsonl` when it exists, and any note or file the user named. Next search session prose with `repisodic recall search` and, when exact raw tool outputs matter, Atuin threads (`atuin_threads_search` for each `items[].worktree.path` from `wt list --minimal --format json` plus the main checkout's parent folder for removed worktrees, then `atuin_threads_read`). Fall back to `recall`'s `transcripts.ts` (never reading unrelated projects), a cloud session, or a pushed branch. Read the last messages, then scan back for decision points; parse a long transcript in a subagent. (handoff, log-decisions, recall)
2-reconstruct-state: Reconstruct the branch and worktree, what already landed (`git log`, `git diff` against the base), the open todos, and the decisions made. The prior trail is authoritative input. Do not re-derive it.
3-diff-done-vs-pending: Compare what shipped against what was planned and name the resume point. Do not rerun the prior repro or redo completed work. A "verify from scratch" pass treats an authoritative trail as untrustworthy.
4-route-remaining-work: Route the remaining work to the matching playbook and pick one verdict. Continue the execution, ship a finished recommendation, ratify or override a prior conclusion, or postmortem a failed run. The routed playbook owns the rest.
5-verify-inherited-claims: Verify the inherited claims against the original goal on the real artifact. A passing prior self-report is not proof.

Reply: where the prior agent stopped, what you inherited versus redid (ideally nothing redone), the resume point, and the outcome.

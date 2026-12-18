# pick-up-session

Applies when: resuming or taking over a prior agent's in-flight work from a tracker issue, a decision log, a session transcript, a cloud session, or a pushed branch.

You own the resume point. Read the prior trail; do not redo it.

1-locate-prior-trail: Read the work's tracker issue and its comments first; with no tracker, read the pull request's comments, where the handoff posts its state. Then read the scratch decision log at `.agents/scratch/<branch-slug>/decisions.jsonl` when it exists. When the user names a prior note or file, read it too. Then find the prior session in Atuin threads when Atuin captures them: search once for each `items[].worktree.path` that `wt list --minimal --format json` prints (`atuin_threads_search` with `cwd` set to the path), and once with `cwd` set to the main checkout's parent folder and `limit` 20, keeping threads whose directory is the main checkout's path followed by `.` or `/`, which finds removed worktrees. Then read the hit with `atuin_threads_read`. When Atuin is not available or finds nothing, use a session transcript of this project only (Claude Code `~/.claude/projects/<project-slug>/*.jsonl`, Codex `~/.codex/sessions/`, or the recall skill's `transcripts.ts`), a cloud session, or a pushed branch. Never read transcripts of unrelated projects. Read the last messages, then scan back for the decision points. Parse a long transcript in a subagent and keep only the reduced timeline. (handoff, log-decisions, recall, guard-the-context-window)
2-reconstruct-state: Reconstruct the branch and worktree, what already landed (`git log`, `git diff` against the base), the open todos, and the decisions made. The prior trail is authoritative input. Do not re-derive it.
3-diff-done-vs-pending: Compare what shipped against what was planned and name the resume point. Do not rerun the prior repro or redo completed work. A "verify from scratch" pass treats an authoritative trail as untrustworthy.
4-route-remaining-work: Route the remaining work to the matching playbook and pick one verdict. Continue the execution, ship a finished recommendation, ratify or override a prior conclusion, or postmortem a failed run. The routed playbook owns the rest.
5-verify-inherited-claims: Verify the inherited claims against the original goal on the real artifact. A passing prior self-report is not proof. (prove-it-works)

Reply: where the prior agent stopped, what you inherited versus redid (ideally nothing redone), the resume point, and the outcome.

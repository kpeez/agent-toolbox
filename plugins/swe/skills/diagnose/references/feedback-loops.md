# Feedback loops

Choose the smallest evidence source that separates the leading hypotheses.

## Useful signals

- A failing test or CLI/HTTP/browser invocation against the real system.
- Replay of a captured request, payload, event log, or trace.
- **Live runtime symptoms:** CPU profile for a spin, heap snapshot for a leak
  (walk retainers to a GC root), trace for a UI glitch; resolve frames to
  `file:symbol:line`.
- **Captured artifacts (`.cpuprofile`, `.json.gz`, spindump, heap snapshot):**
  parse large captures in a subagent or load into SQLite (`sample`/`frame`/
  `node` rows) before querying hot paths; diff paired captures when available.
- A throwaway harness over the smallest real subset of the system, or a
  bisection/differential loop across commits, versions, or configs.

Keep loops deterministic: pin time and randomness, isolate filesystem state,
and tag temporary debug logs with a unique prefix for clean removal. When a
check passes too easily, suspect the observation method first.

## Performance

Vet any measured number with
[benchmark-checklist](../../benchmark-checklist/SKILL.md) (limiter, run count,
spread, and confounds) before reporting or acting on it. Order fixes cheapest
first: (1) do not do the work, (2) do it once, (3) do less, (4) do it later,
(5) do it off the critical path, (6) parallelize, (7) optimize the hot loop.

## Static-checker diagnostics

For a linter or type-checker false positive or suppression removal:

- Reproduce under the project's own config/preset (not bare defaults outside
  the repo, e.g. pass `--preset default` to `pyrefly` when testing outside a
  configured project).
- Check the live package registry version and bracket regressions with
  `uvx <tool>@<version> check <repro>`.
- Verify a claimed upstream fix by temporarily removing suppressions in a
  worktree and running the repo's real check command.
- Use `reveal_type` and single-factor control repros to isolate the trigger.

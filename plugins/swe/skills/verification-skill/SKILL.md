---
name: verification-skill
description: "Create or maintain a project-local verification skill: either an end-to-end app-surface driver (launch, doctor, drive, feature map) or a single-language invariant/stateful check (Hypothesis/BFS/crash-injection/tear with mutant proofs). Use when the user asks for a verification skill, wants to guard a state machine or invariant permanently, or wants to audit an existing verify-* skill."
argument-hint: "[app, module, or invariant]"
---

# /verification-skill

A verification skill is a project-local skill in `.agents/skills/verify-<target>/`
that gives cold agents a repeatable way to prove behavior against the real
codebase. Its evidence supports a VERIFIED, NOT VERIFIED, or INCONCLUSIVE
verdict, as [verifying-work](../verifying-work/SKILL.md) defines. Write it for
an agent who reads it cold, mid-task, with no prior
knowledge of the repository.

## Project skill layout (teammate-safe)

Put project skills in `.agents/skills/<name>/` (committed; if `.gitignore`
ignores `.agents/`, change it to `/.agents/*` and `!/.agents/skills/`).
Give Claude Code access without clobbering teammates' ignored `.claude/skills/`
directories:

- If `.claude/skills` is already a committed symlink (`git ls-files -s .claude/skills` shows `120000`) pointing to `../.agents/skills`, do nothing.
- Else if `.claude/skills/<name>` is a real file or directory, stop and report it.
- Else run `mkdir -p .claude/skills && ln -sfn ../../.agents/skills/<name> .claude/skills/<name> && git add -f .claude/skills/<name>` (note `-f` is required when `.gitignore` covers `.claude/`).
- Confirm `git ls-files -s .claude/skills/<name>` shows `120000` and `.claude/skills/<name>/SKILL.md` resolves.

Keep helper scripts inside the skill's own `scripts/` folder (no top-level
`formal/` directory), use paths relative to the skill folder inside `SKILL.md`,
and list the one-line check command in root `AGENTS.md` when agents must run it
after editing covered paths.

## Choose the profile and mode

Pick the profile that matches the target:

- **App-surface profile (`verify-<app>`):** launches the real app (web UI, CLI,
  TUI, API, desktop, or hooks), drives user journeys through a feature map, and
  captures observable evidence.
- **Invariant-check profile (`verify-<module>`):** guards high-harm state
  machines, concurrency, retries, crashes, or protocol invariants with one
  repo-level command (`scripts/check.py` or native test runner) plus mutant
  proofs that every rule can fail.

Find any existing matching skill by observation in `.agents/skills/` and
`.claude/skills/` from the working directory up to the repository root:

- None found: use create mode.
- One found: use maintain mode.
- Several found: ask which one, and name the candidates.

Say which profile and mode you chose.

## Create mode

1. `1-interview-the-repo`: Answer from the codebase. Ask the user only what you
   cannot observe.
   - **App-surface profile:** settle five facts — Surface (web UI, CLI/TUI,
     API, desktop, library), Run (exact local dev command, ports, env, seed,
     auth), Drive (existing Playwright/PTY/HTTP harness first, else browser/CDP,
     tmux/PTY, or HTTP), Observe (screenshots, transcripts, bodies, exit codes,
     DB state), and Isolate (whether two instances can run side by side; if
     not, refuse to double-drive a shared instance).
   - **Invariant-check profile:** pick the promise where a break harms users
     most and example tests reach least. Choose the cheapest single-language
     tool that runs directly against the real code:
     - Python: `Hypothesis` `RuleBasedStateMachine`, bounded single-language
       BFS calling real functions, or `sys.addaudithook` crash/fault injection.
     - TypeScript / Rust / Swift: `@anomaly/tear/mbt` (deterministic clock,
       network, browser, Durable Objects, MySQL wire proxy), `fast-check`
       `modelRun`/`asyncModelRun`, or `proptest-state-machine`.
     - Non-code protocols or multi-system runbooks (where no single executable
       function exists): model the state machine in TypeScript
       (`@anomaly/tear/mbt`) or Python (`Hypothesis` / bounded BFS) with reach
       probes, per-rule mutants, source guards, and a recorded sync commit.

   Done when every item has an answer or a named gap.

2. `2-fix-the-checkout`: For app-surface skills, build and start the app as it
   is (fix or report a broken base; create and clean up any irrelevant missing
   scaffolding). For invariant-check skills, run the covered module's existing
   command or tests to confirm the baseline runs cleanly.

3. `3-generate-the-skill`: Write `.agents/skills/verify-<target>/SKILL.md`
   following [Project skill layout](#project-skill-layout-teammate-safe). Give
   it frontmatter with `name: verify-<target>`, a concrete `description` naming
   the covered surface or files and when to run it, and `paths:` listing the
   covered source files. Leave no placeholders.
   - **App-surface sections:**
     - **Launch:** exact startup command from an empty data dir (including
       migrations and seed data), readiness signal (usable, not just port
       open), and teardown. Short-lived CLIs build once and isolate each drive.
     - **Doctor:** one read-only health check (process up, right build, port
       owned by us, auth valid).
     - **Drive:** real selectors and commands (ARIA labels, data attributes,
       prompt strings, routes — never coordinates or tab order).
     - **Evidence:** real user paths, action plus resulting state, side effects
       verified next to UI, mock only at true external boundaries, verify what
       any dry-run skips.
     - **Cleanup:** kill only what you started (never by process name); remove
       scratch state while preserving evidence at its named location.
     - **Helpers:** every script under `scripts/` is executable and its exact
       call appears in `SKILL.md`.
   - **Invariant-check sections:**
     - **The rules:** table with `Rule | Plain sentence | Harm when it breaks`
       readable without knowing the verification tool.
     - **Run it:** one fast offline repo command (for example
       `uv run .agents/skills/verify-<module>/scripts/check.py`), runtime, and
       flags (`--no-mutants`).
     - **How it works, bounds, and coverage:** exact covered functions/files,
       independent invariant computation (never call the function under test to
       compute its own oracle), bounds, and what is left out. For randomized
       stateful machines, include a reach probe confirming every rule and
       branch fires.
     - **Able to fail (mutants / broken variants):** include at least one
       mutant or broken variant per rule so the script proves every rule can
       fail. Never weaken a rule or label a violation an "expected baseline" to
       pass; fix product code or report the finding with its shortest path.
     - **Sync commit (only for non-code / abstract models):** record the
       sync commit and how to diff covered files when the check does not import
       the real code directly.

4. `4-seed-the-feature-map`:
   - **App-surface profile:** write `verify-<app>/features/README.md` and one
     file per user-facing feature (start with the top 3 to 5) matching
     [the feature-map example](references/feature-map-example/README.md) with
     the four H2 sections `Sub-features`, `How to get to it (user POV)`,
     `Driving it with <harness>`, and `Gotchas`. Never weaken a journey for
     missing preconditions; fail and record the gap in `Gotchas`.
   - **Invariant-check profile:** write the executable check script in
     `scripts/` (for example `scripts/check.py`) with independent rule checks
     and per-rule mutants, plus any small fixture data in the skill folder,
     and add its one-line trigger entry to root `AGENTS.md`.

5. `5-prove-the-generated-skill`:
   - **App-surface profile:** run Launch, Doctor, one mapped feature, Evidence,
     and Cleanup end to end. Confirm evidence survives Cleanup, and clean up
     after every failed attempt. List any stand-in setup steps left unverified.
   - **Invariant-check profile:** follow the generated skill once through its
     repo command; confirm every rule passes (or fails only on real reported
     findings) and every mutant/broken variant fails on its target rule. If
     the skill checks real code, inject one scratch break in product code,
     confirm the command catches it, and revert the scratch break byte for
     byte. A verify skill that never ran is a draft.

6. `6-hand-over`: Confirm `.claude/skills/<name>` resolves as a committed
   mode-`120000` symlink (or repo-level `.claude/skills` folder symlink).
   Report the skill path, covered features or rules, tool choice and bounds,
   findings in plain words, what was proved, and any unverified gaps. Tell the
   user that running `/verification-skill` again maintains or audits the skill.

## Maintain mode

A verification skill goes stale when the app or covered code changes. Pick one
outcome and say which:

- **clean** (`in sync`): every feature or covered file was checked and nothing
  needs updating. No branch, no PR.
- **changed** (`updated`): proven corrections to the skill, harness, map, or
  model are ready to ship.
- **bug** (product regression): the verification describes the current contract
  and the product breaks it. Record the counterexample or live repro in plain
  words; never weaken a rule or hide a regression with a doc edit.
- **blocked**: coverage could not finish or could not ship safely. Name the
  exact blocker.

Edit only the verification skill's own folder (plus root `AGENTS.md` and the
`.claude/skills/<name>` symlink if needed). Never edit product code unless the
user asks.

1. `1-clean-the-index`:
   - **App-surface:** reconcile `features/README.md` with sibling files (fix
     missing, extra, duplicate, and dead entries).
   - **Invariant-check:** run the check as-is first, then inspect covered files
     and `git diff <sync-commit>..HEAD` (when a sync commit is recorded) or
     recent changes to covered paths to see whether code moved, a new path
     writes guarded state, or a promise changed on purpose.

2. `2-run-the-source-wave`:
   - **App-surface:** launch one read-only subagent per feature file in
     parallel to summarize source behavior, cite likely doc drift, and return
     one live recipe.
   - **Invariant-check:** classify every change to covered code as `no effect`,
     `stale check` (harness/model must match new code shape), `promise changed
     on purpose` (cite commit/doc/test evidence), or `promise may be broken`
     (bug candidate).

3. `3-reconcile`:
   - **App-surface:** merge overlapping recipes into minimal app states,
     spot-check cited drift, and sweep recent churn for unmapped surfaces.
   - **Invariant-check:** update the harness, model, or mutant anchors from the
     code before rerunning (never shape updates to force a pass). Change a
     rule only for an intentional promise change with cited evidence.

4. `4-run-the-live-pass`:
   - **App-surface:** exercise every feature live. Hold three invariants:
     (1) run Doctor before the first drive, on each fresh CLI session, and
     after any failed drive; (2) evidence survives every cleanup; (3) clean up
     all drive residue after both passes and failures. Re-drive every harness
     fix live. Mark `verified-unreachable` only with the concrete unmet
     prerequisite.
   - **Invariant-check:** rerun the full check including mutants and reach
     probes. If it passes after an update, inject one deliberate break in
     covered code to confirm it still fails, then restore byte for byte. If it
     fails, replay the counterexample against the real code to separate
     harness/model drift from a genuine product bug.

5. `5-triage`: Sort each finding into **doc drift** (fix the skill/map),
   **harness or check gap** (fix the script/model and re-prove live), or
   **product bug** (report with plain-English steps, harm, and introducing
   commit; keep out of verification edits). Advance `Sync commit` when
   applicable only after confirming sync.

6. `6-ship-or-stop`: For `changed`, re-read every edited file and publish as
   one PR only when the Publication authority rule in
   [ship-pr](../ship-pr/SKILL.md) covers it; otherwise leave verified local
   edits and report their state. For `clean`, `bug`, or `blocked`, publish
   nothing. Keep short run notes in `.agents/scratch/<branch-slug>/`
   ([agent scratch](../../references/agent-scratch.md)) without committing
   them.

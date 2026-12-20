---
name: verify-pr-lifecycle
description: Model-check the swe pull-request lifecycle with @anomaly/tear and cross-check pr_body.ts - publication authority, the patch-id verdict, ready and merge, the stack frontier, and the tracker issue status - for one PR and for a stack. Use when a change touches the Publish, Land, or Finalize rules in plugins/swe/skills/ship-pr, its stacked reference, plugins/swe/skills/ship-pr/scripts/pr_body.ts, or the babysit-pr, ship-stack, or autopilot-full playbooks, or when the check fails.
paths:
  - plugins/swe/skills/ship-pr/SKILL.md
  - plugins/swe/skills/ship-pr/references/stacked.md
  - plugins/swe/skills/ship-pr/references/verdict-brief.md
  - plugins/swe/skills/ship-pr/scripts/pr_body.ts
  - plugins/swe/hooks/pr-body-gate.sh
  - plugins/swe/skills/swe-mode/playbooks/babysit-pr.md
  - plugins/swe/skills/swe-mode/playbooks/ship-stack.md
  - plugins/swe/skills/swe-mode/playbooks/autopilot-full.md
---

# Verify the pull-request lifecycle

The swe plugin writes the pull-request lifecycle as prose (`ship-pr`
publishes drafts, Land merges with an independent verdict keyed to the
patch-id, Finalize marks a draft ready, and the playbooks land a stack from
the bottom) and enforces key landing and draft rules in the `pr_body.ts`
PreToolUse hook. `scripts/model.ts` and `scripts/pr-lifecycle.tear.ts`
model the written protocol under `@anomaly/tear` model-based testing across
arbitrary step orders and concurrent pushes, and `scripts/pr-body-guard.ts`
cross-checks the real `pr_body.ts` hook through `plugins/swe/hooks/pr-body-gate.sh`.

## The rules

| Rule | Plain sentence | Harm when it breaks |
| --- | --- | --- |
| `MergedPatchVerified` | A merged PR has a PASS verdict whose patch-id is the patch that GitHub merged. | Code that no verifier judged lands on trunk. |
| `DoneOnlyAfterMerge` | The issue is Done only when every PR for it has merged. | The tracker says the work shipped while a PR still waits. |
| `IssueNeverBackward` | The issue status never moves back (In Progress, In Review, Done). | The tracker reopens finished work. |
| `DraftUntilLandOrFinalize` | A PR leaves draft only through Land or Finalize. | A PR looks review-ready with no verdict or re-verification. |
| `ActsWithAuthority` | A PR exists only under a request that authorizes publication, and merges only under one that authorizes a merge. | A question or a local-only request ends in a public PR or a merge. |
| `MergeAtFrontier` | In a stack, a PR merges only after every PR below it merged. | A child lands on trunk without its parent. |

## Run it

From the repository root:

```sh
uv run .agents/skills/verify-pr-lifecycle/scripts/check.py
```

It needs `uv` and `bun`. If `.agents/skills/verify-pr-lifecycle/node_modules/`
is absent, `check.py` runs `bun install --frozen-lockfile` inside the skill
folder (pinned to `@anomaly/tear@0.4.0` in `package.json` and `bun.lock`,
with no root `package.json`).

It runs 12 `@anomaly/tear` model scenarios and 5 real-code `pr_body.ts`
hook and property checks in parallel, in about 3 s, with a deterministic
seed (`--seed 42` by default) and zero `.tear-failures/` residue. Pass
`--verbose` to print every reach probe's trial and step count, or
`--runs <N>` to change the per-scenario trial budget.

It exits 0 only when every check gives its expected result:

- `holds`: all 6 rules hold on the current protocol, and every reach probe
  in `cover` meets its threshold (proving every action, request mode, stack
  frontier merge, and `started -> review -> done` transition executes).
- `past bug`: the protocol before a past fix breaks the rule that the fix
  restored, shrinking to a minimal trace with a deterministic `tpbt1_`
  replay token.
- `mutant`: a broken variant breaks a rule that no past bug broke,
  shrinking to a minimal trace with a `tpbt1_` replay token.
- `hook guard`: the real `plugins/swe/hooks/pr-body-gate.sh` +
  `plugins/swe/skills/ship-pr/scripts/pr_body.ts` hook still rejects
  `gh pr create` without `--draft`, rejects `gh stack merge`, requires
  exact `--match-head-commit` (and blocks `--auto` / `--admin`), enforces
  live `git patch-id --verbatim` match with PASS verdict and TOCTOU recheck
  on `gh pr ready` and `gh pr merge`, and round-trips
  `parseVerificationRecord` under `@anomaly/tear/pbt`.

To replay any failing witness deterministically:

```sh
.agents/skills/verify-pr-lifecycle/node_modules/.bin/tear test \
  .agents/skills/verify-pr-lifecycle/scripts/pr-lifecycle.tear.ts \
  --test <test-id> --plant-bug --replay <tpbt1-token> --twice
```

## Findings in the current protocol

None open. Both historical findings below are now closed and retained as
`past bug` regression checks in `scripts/check.py`:

- **`gh stack merge` unpinned merge (`past-bug-stack-merge`)** — closed by
  `98e6ea4`, which banned bulk `gh stack merge` in `pr_body.ts`, `ship-pr`,
  `stacked.md`, and `ship-stack.md` in favor of bottom-up head-pinned
  merges.
- **Verdict carry-over across test/doc/wording edits (`past-bug-noise-carry`)**
  — closed by `98e6ea4` in `ship-stack.md` and by unifying
  `autopilot-full.md` to require a fresh independent verdict whenever
  `git patch-id --verbatim` changes.

## How the model maps to the protocol

Each action in `scripts/model.ts` and `scripts/pr-lifecycle.tear.ts` is one
step that the protocol allows. Lines are at the sync commit below.

| Action | Protocol |
| --- | --- |
| `selectRequest` (`request`) | Publication authority, `ship-pr/SKILL.md:12-29`. `hold` is a question, a review, a local-only request, or a hold point; `publish` is `/ship-pr`; `finalize` is `/ship-pr finalize`; `implement` is an implementation request or a request to merge. |
| `publish` | Publish 1-7, `ship-pr/SKILL.md:95-155`; a stack is one `gh stack submit --auto`, `stacked.md:16-25`. |
| `push` | Any push to an open PR's branch: a fix wave (Drive to green 4), a conflict move (`ship-stack.md:12`), an owner's fix round (`autopilot-full.md:11`), a bot, or a person. `maxPushes` bounds them. |
| `getVerdict` | Land 1-2, `ship-pr/SKILL.md:215-229`, and `verdict-brief.md`: the verdict names the head it judged. |
| `recheck` | Land 3, `ship-pr/SKILL.md:230-236`; `ship-stack.md:11`. |
| `markReady` | Land 4, `ship-pr/SKILL.md:237-249`. It acts on the last recheck, not on the live head. |
| `merge`, `mergeRefused` | Land 5, `ship-pr/SKILL.md:250-262`: `gh pr merge --match-head-commit <head-sha>`; `ship-stack.md:12` for each PR of a partial run. |
| `MergeAtFrontier`, `frontier()` | `ship-stack.md:10` and `:12`, `babysit-pr.md:8`, `ship-pr/SKILL.md:263-270`. |
| `stackMerge` | Historical bulk `gh stack merge` path removed by `98e6ea4` (now explicitly blocked in `ship-pr/SKILL.md:265-268`, `stacked.md`, `ship-stack.md:12`, and `pr_body.ts`; retained in `scripts/model.ts` for the `past-bug-stack-merge` run and the 0-push control run). |
| `finalizeReady` | Finalize 1-4, `ship-pr/SKILL.md:273-286`, with no merge authority. |
| `issueToReview`, `issueToDone` | Finalize 5, `ship-pr/SKILL.md:287-294`. |
| `trackerClosesIssue` | Publish 6, `ship-pr/SKILL.md:141-152`: the top PR carries `Closes <key>`, and the tracker closes the issue when it merges. |
| `DraftUntilLandOrFinalize` | `ship-pr/SKILL.md:83-85`. |

`variant` selects the current protocol or a past or broken one. Each past
bug was replayed against the protocol text at the commit before its fix:

- `proactivePublish`, fixed by `c491b05` (2026-09-07). From `566458c`
  (2026-08-12), `ship-pr` ran "proactively by default ... never wait for the
  user to ask" (description and line 14 at `c491b05^`). Path:
  `selectRequest(hold) -> publish`.
- `finalizeMovesDone`, fixed by `c491b05`. Finalize at `c491b05^` ran
  `gh pr ready` (line 147), then "move them to review/done per the tracker's
  states" (line 148), and merging was "not part of this skill" (line 134).
  Path: `selectRequest(finalize) -> publish -> finalizeReady(1) -> oldFinalizeMovesIssue`.
- `readyOnRequest`, fixed by `c57bc85` (2026-10-29). At `c57bc85^`, lines
  78-80 let a request change the draft state in any mode. Path:
  `selectRequest(...) -> publish -> readyOnRequest(1)`.
- `noiseCarry` is the `ship-stack` and `autopilot-full` finding above.

The mutants: `unpinnedMerge` (Land merges without `--match-head-commit`),
`anyVerifiedMerges` (a verified PR above the frontier merges), and
`reviewAfterMerge` (Finalize 5 without "waits for merge" or "never
backward"). Since `4561e00` (2026-10-13) every written agent merge was
pinned, and before it the merge was a human action, so no past protocol
breaks `MergedPatchVerified` through an unpinned `gh pr merge`.

### Bounds

Four `holds` scenarios (300 trials each at seed 42): one PR with each
request and two pushes, one PR with each request and one push, a stack of
three with pinned bottom-up merges and two pushes, and a stack of three
with `stackMergeOn: true` and zero pushes. Five `past bug` and three
`mutant` scenarios run under `--plant-bug` (stack of two with one push for
`past-bug-stack-merge` and `mutant-any-verified-merges`; one PR with two
pushes for the rest).

### Left out

CI and mergeability (Land 3 and 4 check them), review threads, commit
grouping, PR-body content formatting beyond the draft and landing guards,
force-push rules, worktrees, branch cleanup, and the release or deploy
approval in Land 5. A clean restack keeps the patch-id, so the model leaves
it out; a restack that resolves a conflict is a `push`. A ready PR that
gets a FAIL verdict stays ready, because the protocol says nothing else.
The tracker's GitHub integration is modeled only for the `Closes` link on
the top PR. The model runs each independent PR of `autopilot-full` as a
single PR. It does not model several independent PRs for one issue, or the
swarm and its verifier rounds.

## Coverage

`plugins/swe/skills/ship-pr/SKILL.md` (Publication authority, Shared rules on
drafts and merges, Publish 5-6, Land, Finalize),
`plugins/swe/skills/ship-pr/references/stacked.md`, `verdict-brief.md`,
`plugins/swe/skills/ship-pr/scripts/pr_body.ts`,
`plugins/swe/hooks/pr-body-gate.sh`, and the playbooks `babysit-pr.md`
(step 2), `ship-stack.md` (steps 2-4), and `autopilot-full.md` (line 7 and
steps 2, 5, and 7).

Sync commit: `02ffb2ea` (parent commit of the Layer 5 `autopilot-full`
consolidation). At that commit and its child consolidation, the model
describes the protocol. Move it forward only after you confirm that the
model describes the protocol at the new commit.

The protocol model does not parse the prose files directly, so after a
change to a covered prose rule, update `scripts/model.ts` and
`scripts/pr-lifecycle.tear.ts` first, then run `scripts/check.py`. Changes
to `plugins/swe/skills/ship-pr/scripts/pr_body.ts` or
`plugins/swe/hooks/pr-body-gate.sh` are executed directly by
`scripts/pr-body-guard.ts`.

## When the check fails

1. Run the check on the base commit and on your change.
2. A `holds` run that fails an invariant: read the shrunk action path
   printed by `scripts/check.py` (or replay its `tpbt1_` token). Walk it
   through the protocol text, one step for each action. When the text
   allows every step, the change opened a hole, or the rule changed on
   purpose. When the text forbids a step, the model is wrong: fix the
   action, not the rule.
3. A `holds` run that fails a reach probe: run with `--verbose` to inspect
   label counts. An unreachable action means a guard tightened too far or
   weights starved that transition.
4. A `past bug` or `mutant` run that fails: the model no longer reaches that
   bug, or it broke a different rule first. Check that the variant still
   matches the old text.
5. A `hook guard` check that fails: `pr_body.ts` or `pr-body-gate.sh`
   regressed on a draft, `gh stack merge`, `--match-head-commit`,
   `patch-id`, or `parseVerificationRecord` invariant. Fix the hook or
   update the guard only when the promise changed intentionally.
6. Change a rule only when the promise changed, and say why in the same
   change. Never flip an expected result only to make the check pass.

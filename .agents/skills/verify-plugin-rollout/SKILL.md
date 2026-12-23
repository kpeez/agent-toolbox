---
name: verify-plugin-rollout
description: Model-check the plugin rollout with @anomaly/tear and cross-check the real catalog, isolation, and version gate scripts - PRs that change plugin folders and catalogs, the required checks, the merge, and the update of each Claude Code config folder and Hermes profile - across step orders. Use when a change touches the install or update steps in the READMEs, docs/contributing.md, the marketplace catalogs, or plugin_catalogs.py, plugin_isolation.py, or manifest_versions.py, or when the check fails.
paths:
  - README.md
  - plugins/swe/README.md
  - plugins/lab/README.md
  - plugins/uni/README.md
  - docs/contributing.md
  - .claude-plugin/marketplace.json
  - .agents/plugins/marketplace.json
  - .github/scripts/plugin_catalogs.py
  - .github/scripts/plugin_isolation.py
  - .github/scripts/manifest_versions.py
---

# Verify the plugin rollout

A plugin change reaches a user in two parts. First, a PR changes the tree on
`main`, after `.github/scripts/check.py` passes on its commit. Then the operator
updates each config folder of each agent host: each Claude Code config folder
(each `CLAUDE_CONFIG_DIR`) and each Hermes profile.

The promise: after the documented update steps, every config folder loads the
merged commit, no folder loads an agent's uncommitted edits, and `main` has
catalogs that match the plugin folders and no plugin that names another
plugin's skill.

## The rules

`scripts/model.ts` and `scripts/plugin-rollout.tear.ts` check each rule across
protocol runs with `@anomaly/tear@0.4.0`.

| Rule | Plain sentence | Harm when it breaks |
| --- | --- | --- |
| `DocStepsReachEveryFolder` | After the operator runs every documented update step, every config folder loads the merged commit. | A session in a stale folder runs old skills and hooks, and nobody knows. |
| `NeverLoadsUncommittedEdits` | No config folder loads edits that are not on `main`. | An agent's unreviewed edits become the skills of every session. |
| `FoldersListed` | Each catalog lists each plugin folder. | That host cannot install the plugin. |
| `EntriesPointAtFolders` | Each catalog entry points at a plugin folder that exists. | The install of that entry fails. |
| `NoCrossPluginNames` | No plugin names a skill of another plugin. | A user who installed one plugin is sent to a skill that does not exist. |

## Run it

From the repository root:

```sh
uv run .agents/skills/verify-plugin-rollout/scripts/check.py
```

It needs `uv` and `bun`. Dependencies stay local to this skill folder in
`package.json` and `bun.lock` (no root `package.json`). When `node_modules/` is
absent, `scripts/check.py` installs `@anomaly/tear@0.4.0` from `bun.lock`
(trying `--offline` first).

It runs 11 Tear protocol tests in parallel (about 5 s at default `--runs 400
--seed 42`), 10 real-code gate cross-checks against `.github/scripts/`, and a
check that no `.tear-failures/` residue remains. It exits 0 only when every
check gives its expected result:

- `holds` (3 runs): each listed rule holds on today's protocol and every reach
  probe meets its coverage threshold, proving every action and diff fires.
- `finding` (3 runs): a known hole in today's protocol still breaks its rule.
- `past bug` (4 runs): the protocol before a past fix breaks the rule that the
  fix restored.
- `mutant` (1 run): a broken catalog check breaks a rule that no past bug
  broke.
- `gate` (10 checks across 8 synthetic trees): the real
  `.github/scripts/plugin_catalogs.py`, `plugin_isolation.py`, and
  `manifest_versions.py` accept a clean tree and reject each broken tree shape
  modeled by `gate()` and the no-version rule.

For each rule that breaks, `scripts/check.py` prints the shrunk action path and
a deterministic `tpbt1_` replay token. Replay any counterexample directly:

```sh
.agents/skills/verify-plugin-rollout/node_modules/.bin/tear test \
  .agents/skills/verify-plugin-rollout/scripts/plugin-rollout.tear.ts \
  --test <test-id> --replay <tpbt1_token> --twice
```

Flags on `scripts/check.py`: `--runs N`, `--seed N`, `--probes` (prints
per-label reach counts on every `holds` run), and `--keep` (keeps the Tear JSON
report and synthetic gate trees under `.agents/scratch/`).

## Findings in today's protocol

The check keeps each finding as a `finding` run, so a fix shows up as a
failing run. When a fix lands, move its run to `holds`.

- **The Claude Code update steps reach only the active config folder.**
  `DocStepsReachEveryFolder`. The README steps run
  `claude plugin marketplace update` and `claude plugin update` and name no
  config folder, so they act on the folder of the shell's
  `CLAUDE_CONFIG_DIR`. Each config folder has its own
  `installed_plugins.json` and plugin cache. The Hermes steps say "for each
  profile"; the Claude Code steps do not. This happened on 2026-11-18: one
  rollout updated only the active folder of a host with three. A replay on
  Claude Code 2.1.330 with two scratch config folders and a scratch git
  marketplace: after the README steps in one folder, that folder loaded the
  new commit and the other kept the old one.
- **Two PRs that pass the checks on different bases can merge into a broken
  `main`.** `FoldersListed` and `NoCrossPluginNames`. The pre-push hook
  checks the tip of the pushed branch, and nothing requires it to contain the
  current `main` when the PR merges. A replay with real git squash merges and
  the real check scripts: a PR that deletes `plugins/uni`
  and its catalog entries passes, a PR that adds a skill file under
  `plugins/uni` passes, and after both merge, `plugin_catalogs.py` fails with
  `add an entry for plugins/uni`. In the same way, a PR that adds a plugin
  `newp` passes, a PR that adds `newp:helper` to a swe skill passes (no
  folder `newp` yet), and after both merge, `plugin_isolation.py` fails. The
  next run of `check.py` on a branch from the new `main` shows the break, but
  only after the merge. The real-code gate cross-check in this skill's
  `scripts/check.py` verifies both real scripts directly on these synthetic
  trees.

## Past bugs

Each variant is the protocol before its fix.

- `versionKey`, 2352b4b (2026-07-16), fixed by f02383d: Claude Code
  keyed updates on the manifest `version`. A PR changed content and kept the
  version, so `claude plugin update` said `already at the latest version`.
  The same replay shows it on a plugin with `"version": "1.0.0"`.
- `externalDirs`, 2026-11-19, fixed by 94537ee: Hermes read the
  checkout's skills through `skills.external_dirs`, and an agent's edits in
  the checkout became the loaded skills.
- `noCatalogCheck`, 7bbb754 (2026-07-16), fixed by 0f729df: a new plugin was
  listed in the Claude Code catalog only. `plugin_catalogs.py` on 7bbb754
  prints `add an entry for plugins/llmos` and exits 1.
- `noIsolationCheck`, before 3cb84a7 (2026-11-15): swe, lab, and uni named
  each other's skills. `plugin_isolation.py` on 3cb84a7's parent finds 7
  references and exits 1.
- The mutant `listedOnlyCheck` drops the half of `plugin_catalogs.py` that
  checks that each entry points at a folder.

## How the model maps to the protocol

| Action | Protocol |
| --- | --- |
| `Init(extra)` | Starts with `main` either lacking `extra` (`false`) or containing `extra` listed in both catalogs (`true`). |
| `PrOpens(p, diff)` | A PR with one change from `ALL_DIFFS`, which merges with no git conflict at that time. |
| `ChecksRun(p)` | `check.py` on a PR branch that contains `main` as it is now: `plugin_catalogs.py` (`FoldersListed`, `EntriesPointAtFolders`) and `plugin_isolation.py` (`NoCrossPluginNames`). |
| `PrMerges(p)` | A squash merge after the checks passed. GitHub enforces neither the checks nor a current base, so the model assumes that the author ran `check.py`, through the pre-push hook or by hand. |
| `ClaudeUpdates(d)` | `plugins/swe/README.md`: `claude plugin marketplace update`, then `claude plugin update`, in one config folder. The key is the marketplace HEAD SHA (`docs/contributing.md`), or the manifest version in `versionKey`. |
| `HermesInstalls(d)` | `README.md`: `hermes -p <profile> plugins install ... --ref <sha> --force` for each profile. |
| `AgentEditsCheckout`, `CheckoutPulls` | An agent edits the live checkout; the checkout pulls `main`. |

`documented(d)` holds the steps that the docs give: the active Claude Code
folder, and each Hermes profile. `manifest_versions.py` keeps `version` out of
the manifests, so today's runs have no `editCoreBump` change.

### Bounds

One or two Claude Code config folders, one or two Hermes profiles, one or
two PRs, and two plugins: `core`, which every tree has and whose edits the
rollout ships, and `extra`, which PRs add and remove. Each PR merges at most
once.

### Assumptions

- The two README update commands run as one step.
- A new file under a deleted folder merges with no conflict. A PR that adds a
  folder that exists, or deletes one that is gone, conflicts.
- A plugin folder exists when its manifest exists.

### Left out

Codex (it reinstalls every plugin when the marketplace commit changes, also
at session start), agy (one folder; reinstall copies the files), and
`npx skills`. A session restart: the model checks what a new session loads.
The hook-runtime rules of `hook_runtime.py`. A failed update, such as the
Codex LFS timeout.

## Coverage

| Protocol | Model and real-code checks |
| --- | --- |
| `README.md`, and the update steps in `plugins/{swe,lab,uni}/README.md` | `ClaudeUpdates`, `HermesInstalls` in `scripts/model.ts` |
| `docs/contributing.md` "Versions", `manifest_versions.py` | update key in `ClaudeUpdates`, plus real `manifest_versions.py` gate checks |
| `.github/scripts/plugin_catalogs.py`, `plugin_isolation.py` | `gate()` and `ChecksRun`, plus real script gate checks on synthetic trees |
| The `main-protection` ruleset | `PrMerges` in `scripts/model.ts` |

`scripts/check.py` executes the real `.github/scripts/plugin_catalogs.py`,
`plugin_isolation.py`, and `manifest_versions.py` on synthetic trees, so a
regression in those scripts fails the check directly. Changes to prose steps in
the READMEs or `docs/contributing.md` still need a matching update to
`scripts/model.ts` before running the check.

## When the check fails

1. A `holds` run that fails: read the shrunk action path and replay token
   printed by `scripts/check.py` (use `--keep` for the full JSON report), and
   replay it against the real steps in scratch config folders and a scratch
   git repository. When every step happens, the change has a bug. When a
   step cannot happen, fix the action, not the rule. If a reach probe fails,
   check whether a change disabled an action or narrowed the reachable diffs.
2. A `finding` run that fails: the change closed the hole. Move the run to
   `holds`, add reach probes, and remove the finding from this file.
3. A `past bug` or `mutant` run that fails: the model no longer reaches that
   bug. Check that the variant still matches the old protocol.
4. A `gate` check that fails: the real `.github/scripts/` script stopped
   matching `gate()` or the no-version rule. Fix the script regression, or
   update both the model and the gate check when the rule changed on purpose.

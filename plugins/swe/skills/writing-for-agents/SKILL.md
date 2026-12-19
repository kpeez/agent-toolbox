---
name: writing-for-agents
description: "Write, edit, or prune agent-facing documents: skills, AGENTS.md, CLAUDE.md, and prompt rules. Use when authoring a skill, trimming bloated instructions, or auditing agent prose."
argument-hint: "<skill, AGENTS.md, or directory>"
---

# Writing for agents

Author or prune any file an agent reads: skills, `AGENTS.md`, `CLAUDE.md`, and
reference docs. Read [SKILL-MECHANICS.md](SKILL-MECHANICS.md) when editing a
skill's frontmatter, invocation mode, or router behavior. Apply the
[prose rules](../writing/references/prose.md).

## Steps

1. `1-inventory-and-classify`: List every agent-facing file in scope (`AGENTS.md`, `CLAUDE.md`, `.agents/skills/**`, `.claude/rules/**`, `.claude/skills/**`, and spec docs). Classify each claim into one of three buckets: restates code/types/config, mechanically enforceable, or irreducible judgment call.
2. `2-enforce-and-delete-dead-prose`: Delete claims that restate code, types, scripts, or active linters. Convert mechanically enforceable rules into types, lints, checks, or tests using [correct](../correct/SKILL.md), prove each check fails on a real violation, and delete the replaced prose completely. Never leave duplicate prose beside an enforcer. Keep operational, runtime, and security guardrails until enforcing code exists and passes verification.
3. `3-shape-pointers-and-hierarchy`: Place each surviving rule on the right disclosure tier (in-file steps for the main sequence, in-file reference for flat rules needed on every branch, disclosed sibling files behind crisp context pointers for branch-only detail). Choose the skill invocation mode per [SKILL-MECHANICS.md](SKILL-MECHANICS.md).
4. `4-cut-to-decisions`: Delete model-default no-op sentences, restatements, and negative-prohibition lists. Keep only prose that changes an observable decision, with positive target directives and checkable completion criteria.
5. `5-validate-and-ablate`: Check frontmatter, relative links, packaging rules, and always-on byte cost. When surviving multi-file prose needs empirical justification, run a blinded ablation via [evaluate-agent-change](../swe-mode/playbooks/evaluate-agent-change.md) with a pre-registered prune threshold, inspect raw transcripts for actual file opens, and delete prose that fails the bar.

## Authoring and pruning checklist

- **Sharpen context pointers.** Every always-loaded line (`AGENTS.md`, visible skill `description`) pays token and attention cost on every turn. Front-load the action, list one trigger per distinct branch, collapse synonyms, and cut facts the body already carries.
- **Protect the disclosure ladder.** Keep always-on root files (`AGENTS.md`, `CLAUDE.md`) to concise unencodable guardrails. Push branch-specific detail into on-demand skills or disclosed sibling files so long reference blocks do not bury active steps.
- **Co-locate related rules.** Keep a concept's definition, rules, and caveats under one heading in one authoritative file. Point to the single owner instead of duplicating summaries across skills.
- **Never cache cheap lookups.** Leave commands, scripts, directory layouts, and `--help` output to the environment where they cannot drift. Document only unwritten conventions, non-obvious rationale, and real gotchas.
- **Write checkable completion criteria.** Replace vague bounds ("understanding reached", "be thorough") with observable states ("every modified model accounted for", "repro fails before fix and passes after"). When later steps tempt premature completion, sharpen the bound first; split across a subagent or handoff boundary only when the rush persists.
- **Prompt the positive.** Prohibitions pull forbidden behavior into attention. State the target behavior directly ("write one-line summary comments for public APIs"); use a hard ban only for real safety guardrails and pair it with the positive action.
- **Use pretrained leading words.** Prefer compact terms the model already understands (`idempotent`, `characterization test`, `red-green`) over coined jargon that requires paragraphs of explanation.
- **Hunt no-ops by running the doc.** If removing a sentence does not change model behavior on a real task, delete the whole sentence rather than trimming words.

## Reply

Report the files edited or deleted, byte-size delta before and after (for
audits), enforcers added via `correct`, invocation mode and always-on cost
(for skills), and validation or ablation results.

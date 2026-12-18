---
name: no-prose
description: "Audit unstructured agent-facing prose, replace enforceable rules with code, types, lints, and tests, and prune remaining text by blinded ablation. Use for /swe:no-prose."
argument-hint: "[dir or path]"
disable-model-invocation: true
---

# No prose

Audit unstructured agent-facing text in scope, replace enforceable rules with executable code, types, lints, or tests, and keep only prose that proves its value under blinded ablation.

Scope defaults to the repository root, or to the directories and files the user names.

## 1. Inventory and classify

List every unstructured agent-facing file in scope, including `AGENTS.md`, `CLAUDE.md`, `.agents/skills/**`, `.claude/rules/**`, `.claude/skills/**`, and architecture or spec docs. For multi-file audits, record each file's byte size and total bytes before and after edits. Classify each individual claim, not whole files alone, into one of three groups (restates code or types, mechanically enforceable, or irreducible judgment call).

## 2. Enforce first and delete dead prose

Apply [principle-encode-lessons-in-structure](../principle-encode-lessons-in-structure/SKILL.md) and the rule-to-enforcer workflow in [correct](../correct/SKILL.md) before you ablate any prose.

1. Delete claims that restate code, types, package scripts, or rules an existing linter or compiler check already enforces.
2. Convert remaining mechanically enforceable claims in scope into types, typed APIs, lints whose error messages name the replacement, or tests. Verify that each new check fails on a real violation, then delete the replaced prose completely. Never leave duplicate prose beside the check.
3. Never delete an operational, runtime, or security rule based on an unbuilt sketch for code you did not inspect or edit. Keep operational, risk, and policy guardrails until real enforcing code exists and passes verification.
4. Shrink always-on root files such as `AGENTS.md` and `CLAUDE.md` to concise survivors that checks cannot catch. Keep task-specific judgment calls in on-demand skills or path-scoped rules instead of moving them into always-on root files.

If zero prose survives Step 2, or if you review a single short file whose only survivors are concise unencodable operational or policy guardrails, stop here and reply concisely without an ablation section or byte-count table. When the user asked only for an audit and pruned files across multiple docs, close with a brief pointer to Step 3 for the surviving prose instead of an unrun plan.

## 3. Run a blinded ablation eval on surviving prose

Follow [evaluate-agent-change](../swe-mode/playbooks/evaluate-agent-change.md) for blinding and grading rules whenever surviving prose needs justification.

1. Pick 1 or 2 representative real tasks from the repository, each with an objective rubric and automated probe tests.
2. Pre-register the prune rule before you run any arm. For example, drop the larger text set unless its median beats the smaller set by at least 2 points with zero probe regressions.
3. Run 3 fresh isolated trials per arm on clean commits that differ only in the text under test:
   - The full-prose arm keeps the current instructions and skills.
   - The domain-only arm keeps domain instructions only.
   - The minimal-root arm keeps minimal root instructions only, with zero skills and zero extra docs.
4. Audit every run's raw transcript for actual file opens and leaks. Distinguish files the agent actually opened from files merely sitting in the system prompt, and flag any cross-arm read of git history, sibling branches, or other runs.
5. Grade blinded diffs and built artifacts only. Strip branch names, commit SHAs, and agent notes before grading. Score with automated probe tests first, plus a blinded judge from another model vendor when subjective criteria remain, swapping candidate order across two passes.

## 4. Report, prune by the rule, and encode failures

1. Report the scorecard across the full-prose, domain-only, and minimal-root arms with medians, trial spreads, probe pass rates, and byte sizes before and after.
2. List every doc and skill that no run opened, every leak or blinding defect found in transcripts or artifacts, and every case where extra text helped or hurt.
3. Delete every doc, rule, or skill that fails the pre-registered prune rule. Never keep prose that missed the bar.
4. Convert every repeated failure mode seen across trials into a test, type, or lint instead of adding new prose.

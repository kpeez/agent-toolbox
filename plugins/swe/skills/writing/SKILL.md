---
name: writing
description: "Write or edit human documentation, READMEs, plans, handoffs, and design visuals. Use when authoring or updating a README, a docs page, a plan, or a visual design summary."
argument-hint: "<document or path>"
---

# Writing

Use this skill for human-facing documentation, plans, handoffs, and design
visuals. Do not load it for ordinary chat replies.

1. `1-find-the-surface`: Find the document type in the table below.
2. `2-read-its-row`: Read the linked guide for that type.
3. `3-apply-the-prose-rules`: Edit the draft against the
   [prose rules](references/prose.md).

| Document type | Read |
| --- | --- |
| README, docs page, plugin guide | [human docs](references/human-docs.md) |
| Skill, `AGENTS.md`, `CLAUDE.md`, agent brief | [writing-for-agents](../writing-for-agents/SKILL.md) |
| PR body, commit message | [PR body](../ship-pr/references/pr-body.md) |
| Handoff, plan | [handoff](../handoff/SKILL.md) or [plan-multi-phase](../swe-mode/playbooks/plan-multi-phase.md), and [show-me](references/show-me.md) for a design or change |
| Design explanation in a reply | [show-me](references/show-me.md) |

## Rules for every document

- Apply the [prose rules](references/prose.md) across the whole draft. Keep
  code, quoted text, and project identifiers verbatim.
- Use [show-me](references/show-me.md) for code visuals in docs, plans,
  handoffs, and design replies. Pick the smallest visual that makes the point.

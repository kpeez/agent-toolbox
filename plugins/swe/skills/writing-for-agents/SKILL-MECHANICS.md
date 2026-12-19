# Skill mechanics

Frontmatter, invocation modes, and router rules for skills. Everything else
about authoring and pruning agent docs lives in [SKILL.md](SKILL.md).

## Invocation modes

Pick a mode by who starts the skill. Every always-loaded description spends
permanent context load on every turn.

- **Model-invoked (default)**: Omit invocation flags and write a model-facing
  `description` with clear trigger branches. Both the model (via its skill
  loader) and the human can start the skill.
- **Model-only**: Set `user-invocable: false` and `disable-slash-command: true`.
  The model sees the description and can load the skill, while the slash menu
  hides it from the human (`user-invocable: false` in Claude Code,
  `disable-slash-command: true` in hosts that honor it).
- **User-invoked / hidden subroutine**: Set `disable-model-invocation: true`
  (and `policy.allow_implicit_invocation: false` in `agents/openai.yaml` for
  Codex, which ignores `disable-model-invocation`). Zero permanent context
  load: the model listing hides it, and a direct Skill-tool call fails. Add
  `user-invocable: false` and `disable-slash-command: true` as well for
  internal playbook subroutines that neither the model nor the human should
  invoke directly.

Shared reference needed by several skills belongs in one plain file under
`references/` or in one shared skill, never duplicated across skills.

## Arguments

Set `argument-hint` when the skill accepts user input: `<x>` for required
input, `[x]` for optional input. Always include a fallback line in the body
so an unreplaced `$ARGUMENTS` placeholder falls back to the user's current
request on hosts that do not expand it. Skip `argument-hint` when the skill
takes no input.

## Router skills

A router skill (`swe-mode`, `lab-mode`) maps natural-language tasks to
playbooks and single-skill routes so the human remembers one entry point:

- Resolve relative paths against `<skill-dir>`, the directory holding the
  router's `SKILL.md` (also given by `Base directory for this skill` or
  `skill_dir` when the host supplies it).
- Load visible skills via the host's skill loader, and read hidden skills and
  `playbooks/<slug>.md` by absolute path built from `<skill-dir>`.
- Track playbook steps in the host task list when available, and end the final
  reply with every step handle and its state (`done` or `skip: <reason>`).

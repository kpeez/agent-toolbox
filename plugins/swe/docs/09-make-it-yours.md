# Make it yours

This page shows how you adapt swe to your own projects and habits. It covers lessons from one session, fixes that stop a repeated mistake, audits that prune agent-facing prose, new skills, tests for a skill change, and your own fork of the plugin.

Start smaller than you think. You do not need many skills on day one. Prompt plainly, watch where agents fail, and add a skill or a check when the same failure comes up a second time.

## Capture a session's lessons with reflect

Right after a task that taught you something, type this:

```text
/swe:reflect that took too long. capture what we learned so the next run doesn't repeat it.
```

[reflect](../skills/reflect/SKILL.md) is user-invoked, so it runs only when you type it. It finds this session's transcript and reads it itself, with no subagents. It keeps only findings that will still hold and would change a future agent's work. It routes each finding to a skill the session used. Then it sorts the findings into Accepted, Rejected, and Backlog lists.

reflect moves to Backlog each finding that a lint, script, type, or check would enforce better than prose. It waits for your approval before it applies any skill edit. Approve a finding only if it would change a future decision. One strange session is an anecdote, not a rule.

## Fix the repository with correct

When you correct agents for the same mistake again and again, the fix belongs in the repository, not in your next prompt. [correct](../skills/correct/SKILL.md) fixes each mistake class at the highest level that works:

1. `architecture` removes the mistake. One owner per piece of state, one supported path per task, and no dead code for an agent to copy.
2. `types` make the bad state impossible to write.
3. `lint-or-check` fails the build with an error that names what to use instead. It uses the linter the repository already runs, or an ast-grep rule with a rule test when that linter cannot express the pattern. Each rule is committed to the project and runs where the other linters run. An ast-grep rule goes in `lint/rules/` with its test in `lint/rule-tests/` when the repository has no ast-grep config.
4. `test` checks the behavior.
5. `docs-last` writes a doc or agent rule, only for a judgment call. Nothing fails when an agent skips a doc.

```text
/swe:correct agents keep calling the database client directly instead of going through the repository layer
```

correct reads the current correction, recent commits and reverts, review comments, and comments that explain workarounds. It groups the mistakes into classes. A class counts at its second occurrence. A bug that the code alone shows counts at its first: the `fix-bug` playbook turns it into a type, lint rule, or check right after the fix. correct fixes the most frequent classes first, one commit per class. It proves that each new enforcer fails on a real past mistake and passes on the fix. When a structural fix works, it removes the instruction that the fix replaces.

correct also keeps a rule-to-enforcer table. In this repository the table is [docs/agent-rule-enforcers.md](../../../docs/agent-rule-enforcers.md), and a line in `AGENTS.md` points to it. Each row names the rule, the past mistakes, the level, the enforcer, and the command that runs it. When you correct a mistake whose rule is already in the table, correct checks that the enforcer still exists and still fails. An enforcer that stopped working counts as a repeat, so the fix moves to a higher level. In a project with no table, correct creates one in a docs file and adds one `AGENTS.md` line that points to it.

reflect and correct split the work. reflect improves skills from one session. correct changes the repository so that a mistake class cannot come back.

## Prune agent-facing prose with no-prose

```text
/swe:no-prose
```

[no-prose](../skills/no-prose/SKILL.md) audits unstructured agent-facing Markdown in scope (`AGENTS.md`, `CLAUDE.md`, `.agents/skills/**`, `.claude/rules/**`, `.claude/skills/**`, and architecture docs). It encodes mechanically enforceable claims as code, types, lints, or tests, and deletes claims that code or existing checks already enforce. When prose survives, it runs a three-arm blinded ablation under [evaluate-agent-change](../skills/swe-mode/playbooks/evaluate-agent-change.md) and deletes any text that misses the pre-registered prune threshold.

correct and no-prose split the work. correct starts from repeated agent mistakes and encodes fixes. no-prose audits existing docs, rules, and skills top-down and deletes prose that fails blinded ablation.

## Author a skill through the playbook

When you know the workflow you want to capture, give it to the router:

```text
/swe:swe-mode write a skill for verifying database migrations in this repo
```

The router matches the [author-skill](../skills/swe-mode/playbooks/author-skill.md) playbook. It also matches an edit to `AGENTS.md` or `CLAUDE.md`. Its steps choose the invocation mode, point to the existing home of each rule instead of restating it, cut each sentence that changes no decision, check frontmatter and links, run the repository's packaging checks, and update the draft PR. The reply states the skill's always-on context cost.

The steps load [writing-for-agents](../skills/writing-for-agents/SKILL.md). Agent-facing prose has a higher bar than prose for people, because each sentence becomes an instruction some future agent follows. Its [skill mechanics](../skills/writing-for-agents/SKILL-MECHANICS.md) page sets the invocation mode by who must start the skill:

| Mode | Who starts it | Frontmatter |
| --- | --- | --- |
| Model-invoked | You or the agent | No switch |
| Model-only | Only the agent or another skill | `user-invocable: false` |
| User-invoked | Only you | `disable-model-invocation: true` |

Codex ignores `disable-model-invocation`. A user-invoked skill also needs `agents/openai.yaml` with `policy.allow_implicit_invocation: false`.

A skill you type with input also sets `argument-hint`, such as `"<question>"`. Claude Code shows it as you type the command. The plugin README lists the same hint for Codex users.

A skill that drives your app to prove behavior is a verification skill. Use [verification-skill](../skills/verification-skill/SKILL.md) for it instead. A skill that checks a property of your code with a model checker, a proof, or another verifier is a formal verification skill. Use [create-formal-verification-skill](../skills/create-formal-verification-skill/SKILL.md) and [maintain-formal-verification-skill](../skills/maintain-formal-verification-skill/SKILL.md) for it. [Verify and ship](06-verify-and-ship.md) covers both kinds.

## Test a skill change before you trust it

A skill edit affects every future session. Test it like the experiment it is. The same goes for a skill you adopt from someone else.

```text
/swe:swe-mode update the review brief so reviewers flag missing migrations, and measure the change against the current version.
```

This matches the [evaluate-agent-change](../skills/swe-mode/playbooks/evaluate-agent-change.md) playbook. It is built around one failure mode. An agent that knows it is under test behaves differently. So each candidate gets an organic task in its own directory, with no evaluation words in any name or prompt, and never learns that other candidates exist. One judge on a different model scores every output under sanitized labels. The playbook grades chain-following from the files each candidate opened in its own transcript, not from what the candidate claims. It writes the metrics and pass thresholds before any run, and reports each metric with run count and interval.

Read every output yourself before you accept the verdict. If you disagree with the judge, suspect the rubric before your own judgment.

The repository also has offline skill-activation evals in [evals/skills/](../../../evals/skills/README.md). They check whether the right skill loads for a request, not whether the result is good. They call no model provider. No activation baseline exists yet. Before a broad release, validate the cases, check that the facet map matches the skill sources, and run the harness tests:

```text
uv run evals/skills/skill_eval.py validate
uv run evals/skills/facets.py check
uv run -m unittest discover -s evals/skills/tests
```

## Fork the plugin

swe is plain Markdown, scripts, and three JSON manifests. To change a playbook, a router rule, or a skill for your own use, fork the repository and install from your fork:

```text
/plugin marketplace add <you>/agent-toolbox
/plugin install swe@agent-toolbox
```

In Codex, run `codex plugin marketplace add <checkout>`, then `codex plugin add swe@agent-toolbox`. The Codex install is a copy, so add the plugin again after each source edit. To try a local edit in Claude Code, start `claude --plugin-dir <checkout>/plugins/swe`. In agy, `agy plugin install <checkout>/plugins/swe` also makes a copy. To have each new session read your edits, link the folder instead: `ln -s <checkout>/plugins/swe ~/.gemini/config/plugins/swe`.

Follow the repository rules in [AGENTS.md](../../../AGENTS.md) and [contributing](../../../docs/contributing.md) when you change the fork:

- Do not add `version` to the plugin manifests. Claude Code then updates on each commit.
- Keep every skill reference pointed at a file that exists in the plugin.
- When you add or rename a playbook, add its line to the Playbooks list in the [router](../skills/swe-mode/SKILL.md#playbooks). The router matches only the playbooks it lists.
- Run the [release checks](../../../docs/release-checks.md) before a broad release.

Do not edit a skill in the middle of a task because it misbehaves. The router's rule is to fix a broken skill in its own PR and keep the task moving. A skill edit mixed into feature work is hard to review and impossible to evaluate.

Next: [Recipes and pitfalls](10-recipes-and-pitfalls.md).

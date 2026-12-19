---
name: swe-mode
description: "Route a software task to its playbook and track every step. Use for multi-step, cross-file, bug-diagnosis, PR/stack, or ambiguous software tasks, or when the user asks which swe workflow fits a task."
argument-hint: "<task>"
---

# swe-mode: route a task to its playbook

Task: $ARGUMENTS

When the task line is empty or still holds an unreplaced placeholder, the task
is the user's current request.

Relative paths in this file resolve against `<skill-dir>`, the directory that
holds this `SKILL.md` (also given by `Base directory for this skill` or
`skill_dir` when the host supplies it). Build the absolute path from
`<skill-dir>` before reading a file. Put this file's absolute path in every
delegate's brief.

## Match

1. Match again each time this skill is invoked and whenever the user says
   "new task". Do not continue an earlier playbook silently.
2. Observe any fact you need to choose a playbook: read code or run a
   command. Ask the user only for a choice that no observation can settle.
3. When one skill owns the whole task, use its line in
   [Single-skill routes](#single-skill-routes).
4. A queue of PRs to build goes to `autopilot-full` when the PRs are
   independent and should merge, and to `autopilot-stack` when they depend
   on each other or the user lands them. A dependent stack goes to
   `autopilot-stack` also when the user asks for the merge. That request is
   the operator's go, and the playbook lands the stack with `ship-stack`
   after its handoff. This step holds also when the user is away.
   A request to plan the queue only is not a build. It goes to
   `plan-multi-phase`.
5. Otherwise, pick the first playbook in [Playbooks](#playbooks) whose line
   fits the whole task. The list runs from narrow to broad. When that
   playbook is `fix-bug`, `build-feature`, or `refactor-structure` and the
   code change is large, cross-cutting, or a multi-day program, use
   `figure-it-out` instead. It writes a bespoke playbook in the same step
   format.
6. Work that no playbook fits also goes to `figure-it-out`.
7. Say `Playbook: <slug>. Reason: <one clause>.` or, for a route,
   `Route: <skill>. Reason: <one clause>.`

## Track

1. For a playbook, read `playbooks/<slug>.md` in full. A limit in its Reply
   line, such as "No PR", holds for the whole task. For a route, load the
   skill. Its steps are the list items that start with a handle
   (``1. `1-name`: ...``) and the headings that are a handle (`## 1-name`);
   other numbered lists are criteria, levels, or rungs, not steps. When the
   skill has modes, each mode has its own list under its heading: use the list
   of the mode that fits the task. Each step's title is its handle.
2. When the host has a task-list tool, create one task per step right after
   you read the playbook or load the routed skill. Copy each playbook step line
   byte for byte; for a routed skill, copy each handle with its first
   sentence. Keep file order, and add task-specific tasks after them.
3. End your final reply with a "Steps" section that gives every handle in
   order with its state. A step you did not do is `skip:` with its reason:

   ```text
   1-reproduce-failure: done
   7-check-blast-radius skip: the change keeps the public signature
   ```

4. Before a step, load each name in its parentheses that you have not loaded
   in this session. The loaded skill's rules win over the step text.

Load a name this way:

- A swe skill, such as `diagnose`: load it with the host's skill loader (as
  `swe:diagnose` when namespaced, else `diagnose`). When the skill is hidden
  from the skill loader or the host has no skill tool, read
  `../<name>/SKILL.md` in full relative to `<skill-dir>`.
- `reviewer agent`: start a fresh native subagent with the
  [review brief](../../references/review-brief.md) and the step's criteria.
  When the step gives none, brief it as the independent reviewer line in
  [implement](../implement/SKILL.md#plans-and-issues) says.
- A playbook slug: read `playbooks/<slug>.md` as reference for that step. Its
  steps do not join the list, and the step text sets the scope.

## Triggers

These hold in every playbook and route, in addition to the steps.

- Starting any subagent: the first line of its brief is
  `Read <path>/worker.md before anything else.`, with `<path>` the absolute
  path of this skill's folder.
- A fork that a run can settle: prototype it with `build-prototype` instead of
  asking. A product or preference call no run can settle: `interview-user`.
- Design across a function boundary: `architect`. Fan-out: `swarm`, or
  `external-agents` when the user asked for another agent CLI. Contested
  design: a `reviewer agent`.
- Authoring or editing a README, docs page, or design visual: `writing`.
- A number you measured: `benchmark-checklist`.
- PR body: follow the [PR body template](../ship-pr/references/pr-body.md) and
  never name the requester or the chat. PR status: `babysit-pr`. Landing a
  green stack: `ship-stack`.
- Review bot comments: judge each on its merits per
  [bot triage](../ship-pr/references/bot-triage.md).
- Long or unattended work: `log-decisions`.

## Autonomy

- **Do it.** Load [ship-pr](../ship-pr/SKILL.md) before the first commit. Its
  rules govern each commit, push, pull request, merge, and release effect.
  Reversible work proceeds without asking: edit code, write a file, start a
  branch, start an eval. An implementation request also covers pushing your
  own branch, opening or updating a draft PR, and merging once the work is
  verified and checks pass, per ship-pr's Publication authority. A local-only
  request or an explicit hold point stops publication. Report what you did
  and why, so the user can correct it.
- **Always pause** before an irreversible write: a force-push to a shared
  branch, a history rewrite on a branch you did not create, a deploy, deleting
  a branch or data, or a message to people outside the project.
- **Session overrides.** "Don't stop", "going to bed", "run until done", or "be
  fully autonomous" means keep going. Decide each call the grant covers, act
  on it, and report it. For a call only the user can make, apply a default,
  report it, and say what the user could choose instead.
- When publication is authorized, open a draft PR at the first meaningful
  commit and push checkpoints during the work. The final `publish-draft-pr`
  step updates that PR; it is not the first push.
- **No is an acceptable answer.** When asked whether to do something, or shown
  an approach, give your real judgment. Decline or push back when the work
  does not earn its place. Agreement is not the default.

## Subagents

- The chat that runs this skill owns the playbook and every spawn. Do not
  spawn a subagent to run the playbook itself.
- Delegates are native subagents. Give a code delegate this file's path,
  the step, the file paths, the named data shape, and the success check. A
  reviewer gets the [review brief](../../references/review-brief.md).
- In Hermes, call `delegate_task` with `tasks: [{goal, context, option}]`.
  The parent selects `option` from the configured `model_map`. Hermes ignores
  plugin `agents/` and `rules/`. Pass any reference file's absolute path in
  `context`, for example `Read /home/demo/.hermes/plugins/swe/references/review-brief.md`.
- Match the model to the job: the strongest model for judgment, prose, and
  the hardest code; a faster one for routine and mechanical work.
- Fresh subagents by default. A fix round, a retry, or a follow-up goes to a
  fresh subagent with the original brief, every later directive, and the
  prior agent's report and branch. Resume an agent only when the work needs
  state that lives in it, such as uncommitted changes or a running process.
- You own every subagent's work. Read the diff and write your own summary.

## Playbooks

Code and investigation:

- `fix-bug`: a reported defect to reproduce, root-cause, and fix.
- `improve-performance`: a measured slowness to improve against a baseline.
- `hillclimb-metric`: sustained improvement of one measurable metric against a
  target, through a loop of measured attempts with one keep-or-revert decision
  per attempt.
- `diagnose-runtime`: diagnose a live runtime symptom, such as a leak, an idle
  CPU spin, or a glitch, from instrumentation of the running process. No fix.
- `diagnose-trace`: diagnose a captured profiling artifact, such as a
  cpuprofile, trace, spindump, or heap snapshot, handed over after the fact.
  No fix.
- `evaluate-agent-change`: measure how a skill or prompt change affects agent
  behavior.
- `author-skill`: write or edit a skill, `AGENTS.md`, or `CLAUDE.md`.
- `build-prototype`: a throwaway sketch to settle a design or behavioral
  decision, or an empirical fork you would otherwise ask the user about, by
  observation.
- `match-visual-parity`: make UI pixel-exact equivalent to a baseline, such as
  matching two implementations or migrating a styling system.
- `refactor-structure`: change structure, keep behavior.
- `build-feature`: new or changed behavior.
- `investigate-question`: a read-only question with a cited answer, including
  "how does X work" and "why was this built this way".

PRs:

- `babysit-pr`: the user asks to babysit, get green, or check on an open PR or
  stack, to drive it to merge-ready: its conflicts, review threads, and CI
  ("anything outstanding on X").
- `ship-stack`: the user asks to land, ship, or merge a green PR or stack:
  verify it independently, then land the contiguous verified run bottom-up
  with a head-pinned merge for each PR.

Long runs and sessions:

- `run-autonomously`: one long task, not a queue of PRs, to drive to a
  checkable exit condition without stopping ("run until done", "/loop until
  X", "going to bed, keep going"). A queue of PRs goes to `autopilot-full` or
  `autopilot-stack`, also when the user is away.
- `plan-multi-phase`: work that spans phases or stacked PRs needs a plan an
  owner runs box by box. The plan is the deliverable.
- `autopilot-full`: a queue of independent PRs to run to merged with full
  autonomy, one owner per PR ("autopilot this queue", "full autopilot").
- `autopilot-stack`: a queue of PRs to build and verify with full autonomy,
  handed to the operator to land, and linked as a stack only where one builds
  on another ("autopilot, don't merge", "stack them, don't ship", "build the
  stack, I'll land it"). PRs that depend on each other come here also when the
  user asks for the merge. Then the playbook lands them with `ship-stack`
  after its handoff.
- `pick-up-session`: resuming or taking over a prior agent's in-flight work
  from a tracker issue, a decision log, a session transcript, a cloud session,
  or a pushed branch.
- `pause-safely`: the user explicitly asks to pause in-flight work, is going
  offline, the host is about to restart, or context compaction is imminent:
  stop the work cleanly so a new session can resume it.
- `clean-worktrees`: reclaiming local disk by pruning merged or abandoned git
  worktrees ("clean up worktrees", "prune safe worktrees", "what's using my
  disk", "free up space").

## Single-skill routes

- Explain a failure, crash, hang, or leak; no fix requested: `diagnose`.
- Verify a fact or caveat empirically before claiming it, choose the strongest
  check (1 static/types/lint, 2 e2e, 3 stateful sim/BFS/model check, 4
  property test, 5 example unit test last resort), or design or judge tests:
  `verifying-work`.
- Audit or prune an existing test suite: `test-audit`.
- Explore competing designs before code: `architect`.
- Propose deepening refactors; no implementation: `codebase-design`.
- Write or edit a README, a docs page, or other prose that is not a skill,
  `AGENTS.md`, `CLAUDE.md`, or a plan of PRs: `writing`.
- Conflicts, review threads, or CI on an open PR, or mark ready and merge a
  verified PR: `ship-pr`.
- Find what a change could break: `blast-radius`.
- Settle open decisions in a plan or design with the user: `interview-user`.
- Write the work's current state for a new session: `handoff`.
- Catch the user up after time away: `ketchup`.
- The user corrects a mistake agents have made before: `correct`.
- Review a session for agent mistakes: `reflect`.
- Run workers on another agent CLI the user asked for: `external-agents`.
- Build or audit the project's own skill that drives its app for
  verification: `verification-skill`.

## Reply

Lead with what changed for the user in concise plain sentences. Give the
playbook slug or route, then what the playbook's Reply line asks for or, for a
route, the skill's own report. Before you raise a caveat, call something
missing or overlapping, or claim a job is still running, run the empirical
check first (`verifying-work` Part 1). Never hand the user a check you could
run. Cite the rung (`1` to `5`) for permanent regression checks, and label each
claim: `VERIFIED`, `NOT VERIFIED`, or `INCONCLUSIVE` for a change (proxied or
unreached checks are `INCONCLUSIVE`, never a pass); a `blast-radius` rung for
a safety fact; and `reproduced`, `inferred from the evidence`, or `unresolved`
for a failure's cause. End with the "Steps" section.

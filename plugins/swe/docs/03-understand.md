# Understand the code before you change it

This page shows you how to make the agent understand the code, and you, before it edits anything. Agents usually fail in one of two ways. They misread what you want, or they lack the context to do the work right. [Put up to five things in a prompt](../README.md#put-up-to-five-things-in-a-prompt) handles the first. This page handles the second.

swe gives you several ways in. `how` explains what the code does now. `why` finds the reasons it has this shape. `recall` and `ketchup` rebuild context you lost. `in-your-own-words`, `go-deeper`, `reframe`, and `wait-what` check that you and the agent mean the same thing. Each one makes the agent explain itself in words you can check.

## Start with a read-only investigation

When the cause is unclear, ask for findings, not a fix:

```text
/swe:swe-mode investigate why background jobs time out every few hours. give me what we know, what data you used, and your best hypotheses. don't change any code yet.
```

A read-only question routes to the [`investigate-question`](../skills/swe-mode/playbooks/investigate-question.md) playbook. It restates the question, traces the code paths, and adds `why` when the question is about motivation. The answer has an Overview, Key Concepts, How It Works, Where Things Live, and Gotchas. For a choice between options, it gives a recommendation with a tradeoffs table instead. Every claim carries its source.

The playbook changes no code and opens no PR. When the findings point at a fix, start the fix as a new task.

## Trace behavior with how

```text
/swe:how do we dedupe notifications? is there an n+1 when we look up subscribers?
```

Ask the question you have. [`how`](../skills/how/SKILL.md) answers at the level of a senior engineer who onboards you onto the subsystem. It starts one read-only subagent with a short brief and presents its output. It starts no explorers, and its answer has no fixed headings.

Nothing routes to `how`. The router and the playbooks trace the code themselves. You invoke `how` when you want this walkthrough. It is hidden from the model's skill list, so you type it. In Codex, type `$swe:how`.

## Find the history with why

```text
/swe:why why was the retry limit set to five? does the reason still hold?
```

[`why`](../skills/why/SKILL.md) answers from the record, not the code. It reads the commits and PR discussions behind the target and behind each later change. It looks at other sources, such as the tracker, chat, and docs, only when that trail is thin.

The answer cites what the authors wrote and marks its own inferences as inferences. It says what the record does not answer, because "nobody wrote down why" is an answer.

The two skills combine well. "do why first, then how" is a good prompt when you suspect the history explains the code.

## Rebuild your context with recall

```text
/swe:recall catch me up on the export work from last week
```

[`recall`](../skills/recall/SKILL.md) reads three records. The work's tracker issue and any scratch decision log hold the last written state. Your Claude Code or Codex transcripts for this repository hold what you did and decided. The shared record (PRs, issues, and chat) holds what happened around the same code. `recall` defaults to the last 7 days and states its scope back to you.

The brief has a short summary, one line per thread with a status tag such as `[open PR #N]`, the recurring problems, and the next move. Load old context first, then give the new input:

```text
/swe:recall my work on the virtualized list from yesterday, then read this bug report.
```

To resume one specific session, use the `pick-up-session` playbook instead. [Run long work](07-long-runs.md) covers it.

## Catch up with ketchup

When you come back to a chat after the agent worked for a while, type:

```text
/swe:ketchup
```

[`ketchup`](../skills/ketchup/SKILL.md) tells you what changed since your last message. It opens with what waits on you. It shows screenshots and diagrams first, then one line for each thing you asked for, then every decision only you can make, each with its recommendation, evidence, and risk. It never cuts a waiting decision to stay short, so you can decide each one from the reply alone. It changes nothing while it reports.

To watch the catch-up instead, type `/swe:ketchup-video`. [`ketchup-video`](../skills/ketchup-video/SKILL.md) shows what happened in a short subtitled video of slides, and lists the calls waiting on you as text under it.

## Ask for a simpler answer with wait-what

When a reply loses you, type:

```text
/swe:wait-what
```

[`wait-what`](../skills/wait-what/SKILL.md) restates the last message with more context, in shorter and plainer sentences, with the project's own terms. It does not start new work.

## Check the agent's reading with in-your-own-words

For a noisy report, such as a long thread or a vague bug, make the restatement the first step:

```text
/swe:in-your-own-words read this thread and restate the underlying issue. don't change any code yet.
```

[`in-your-own-words`](../skills/in-your-own-words/SKILL.md) restates your goals and the problem you want to solve. A misreading shows up in the restatement, before any code exists. Correct it there, and it costs you one message instead of one wrong fix.

## Make a task deeper, not bigger

```text
/swe:go-deeper make the search page feel faster
```

[`go-deeper`](../skills/go-deeper/SKILL.md) answers four questions before the work starts. What would a top expert do here that you did not ask for? What raw material would they start from? Which methods and tools would they use? What check, outside the agent and you, shows the result is right? It gives those answers and the rewritten task in five lines or fewer, then does the rewritten task. It rejects additions that only make the task bigger. When a choice has an experiment that can settle it, the rewritten task asks the agent to prototype the options and recommend one from what it observed. Product and preference choices stay with you. When an answer depends on a preference only you can set, it asks you in rounds, each question with its recommended answer, until no decision is open.

You seldom type it. The SessionStart hook and the router run it on every new task, and skip chat, quick facts, and fully specified mechanical edits. lab and uni have their own identical copy, so each plugin works alone.

## Learn the expert words with reframe

When you cannot name what you want to build, type:

```text
/swe:reframe the settings page saves some fields right away and others only on submit, and people lose edits
```

[`reframe`](../skills/reframe/SKILL.md) starts from your own files, code, and description. When your words could describe more than one problem, it lists the two or three candidate problems with the sign that tells each apart and picks the most likely one. Then it gives 8 to 12 expert terms ranked by how much each changes what you build, each with a checked link to a real project or paper. It borrows terms from 2 or 3 neighboring fields, says where each analogy breaks, and rewrites your description with the new words.

## Avoid skipping this page

Do not skip these skills because "the agent will read the code anyway". An agent that edits without a traced model of the code tends to fix the symptom at the first plausible spot. Running `how` first costs less than the second bug.

Next: [Design the change](04-design.md).

# Understand the code before you change it

This page shows you how to make the agent understand the code, and you, before it edits anything. Agents usually fail in one of two ways. They misread what you want, or they lack the context to do the work right. [Put up to five things in a prompt](../README.md#put-up-to-five-things-in-a-prompt) handles the first. This page handles the second.

swe gives you several ways in. `investigate-question` traces what the code does now. `why` finds the reasons it has this shape. `recall` and `ketchup` rebuild context you lost. Each one makes the agent explain itself in words you can check.

## Start with a read-only investigation

When the cause is unclear, ask for findings, not a fix:

```text
/swe:swe-mode investigate why background jobs time out every few hours. give me what we know, what data you used, and your best hypotheses. don't change any code yet.
```

A read-only question routes to the [`investigate-question`](../skills/swe-mode/playbooks/investigate-question.md) playbook. It restates the question, traces the code paths, and adds `why` when the question is about motivation. The answer has an Overview, Key Concepts, How It Works, Where Things Live, and Gotchas. For a choice between options, it gives a recommendation with a tradeoffs table instead. Every claim carries its source.

The playbook changes no code and opens no PR. When the findings point at a fix, start the fix as a new task.

## Find the history with why

```text
/swe:why why was the retry limit set to five? does the reason still hold?
```

[`why`](../skills/why/SKILL.md) answers from the record, not the code. It reads the commits and PR discussions behind the target and behind each later change. It looks at other sources, such as the tracker, chat, and docs, only when that trail is thin.

The answer cites what the authors wrote and marks its own inferences as inferences. It says what the record does not answer, because "nobody wrote down why" is an answer.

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

## Avoid skipping this page

Do not skip read-only investigation because "the agent will read the code anyway". An agent that edits without a traced model of the code tends to fix the symptom at the first plausible spot.

Next: [Design the change](04-design.md).

---
name: interview-user
description: "Interview the user, one round of questions at a time, until no plan or design decision is open. Use for 'help me decide', 'figure out the approach', 'interview me', 'hash this out', or before you build on scope or design the user has not decided."
argument-hint: "[plan or decision]"
---

Work through the plan with the user until you reach a shared understanding.
Leave no decision assumed. Map the work as a **design tree**: every decision
branches into the decisions that hang off it.

When you start this yourself because the work rests on an open user decision,
state the blocking decision in one line and ask only the blocking frontier. Do
not start an interview for a clear, fully specified task.

Work the tree in **rounds**. The **frontier** is every decision whose
prerequisites are settled. Ask the whole frontier in one round, each question
with your recommended answer, then wait. Each answer moves the frontier
outward; ask dependent questions in a later round.

## 1-ask-a-round

When the host has a built-in question tool, ask one question per frontier
decision with your recommendation first labeled "(Recommended)" and real
alternatives as the other options. Ask open-ended questions in text.

A timed-out round with all responses unanswered is never consent. Switch to the
text format below instead of proceeding on your own recommendations:

```text
Q1 (<short-slug>): <question, with choices when they exist>
Recommended: <recommended answer>

Q2 (<short-slug>): <question>
Recommended: <recommended answer>
```

Word each text question so "yes" accepts your recommendation.

## 2-find-facts-and-leave-decisions

Finding facts is your job, never the user's. Look up facts from code, docs, or
tools before asking, and verify user claims about current behavior against the
code. Put only genuine product, scope, or preference decisions to the user.

## 3-confirm-the-shared-understanding

When the frontier is empty, summarize the settled decisions, rejected
alternatives with reasons, and any open items with owners. Record each settled
decision in the plan, issue, or PR, and proceed on the user's confirmation.

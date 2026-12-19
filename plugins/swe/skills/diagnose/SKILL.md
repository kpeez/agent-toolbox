---
name: diagnose
description: "Investigate bugs, performance regressions, live runtime symptoms (leaks, CPU spins, glitches), or captured profiling artifacts (cpuprofile, traces, spindumps, heap snapshots) using focused evidence. Diagnosis only; no fix. Use when asked to diagnose, debug, profile, or explain a failure."
argument-hint: "<symptom, trace, or failing check>"
---

# Diagnose

Investigate the reported failure, live symptom, or captured artifact with
focused evidence. Diagnosis and repair are separate: a request to diagnose or
explain does not authorize production edits. When repair is authorized,
diagnose first, then fix with [implement](../implement/SKILL.md).

## Procedure

1. `1-state-exact-failure`: State the exact failure mode and observed surface.
   For a captured artifact (cpuprofile, trace, spindump, heap snapshot), treat
   it as a fixed dataset and do not re-run the capture.
2. `2-build-feedback-loop`: Build or capture the smallest focused signal that
   distinguishes hypotheses: a deterministic repro, live CPU/heap/trace
   capture, or queryable parsed artifact (load large traces/heaps into SQLite
   or parse in a subagent to protect context). Read
   [references/feedback-loops.md](references/feedback-loops.md) for specialized
   harnesses, static-checker bisection, or profiling tactics.
3. `3-seed-from-history`: When you suspect a regression, trace commit and PR
   history with [why](../why/SKILL.md).
4. `4-rank-hypotheses`: Rank falsifiable hypotheses and change one variable per
   probe (`If <X> is the cause, changing <Y> removes the symptom`). When two
   fixes or probes sharing one premise fail, stop, write the premise down, and
   test it directly. For live runtime symptoms, confirm the mechanism via
   debugger/probe and map hot frames or retainers to `file:symbol:line`.
5. `5-label-confidence`: Label the cause `reproduced`, `inferred from the
   evidence`, or `unresolved`. Confirm mechanisms in source or with a probe
   (or a paired before/after capture) before calling them proven. Trace
   symptoms to the first place the system went wrong; a guard is a fix only
   for a legitimate state.
6. `6-remove-instrumentation`: Remove task-owned temporary instrumentation and
   scratch harnesses.

## Close out

Report the confirmed or leading cause with its label, `file:symbol:line`
location, exact evidence/artifact paths, and remaining limits. Keep the
minimized repro for [verifying-work](../verifying-work/SKILL.md) if a fix
follows. Recommend `codebase-design` only when evidence shows real coupling or
testability friction.

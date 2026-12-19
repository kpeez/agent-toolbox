---
name: verify-eval-budget
description: Verify the eval-batch budget in evals/skills/run_eval.py (Batch.reserve, Batch.release, spend, finished, prepare, and a resume after a kill) directly on the real Python code with exhaustive BFS, Hypothesis stateful testing, and real-code mutants. Use when a change touches those functions, the run.json fields they read, or how execute hands runs to workers, or when the check fails.
paths:
  - evals/skills/run_eval.py
---

# Verify the eval-batch budget

## The rules

Each rule holds in every state that the workers and restarts can reach:

| Rule | Plain sentence | Harm when it breaks |
| --- | --- | --- |
| `CapSafe` | Known spend, plus the stop amount for each attempt with no known cost and for each launch in flight, never passes `--max-total-usd`. | A batch can spend more real money than its cap. |
| `NoFalseStop` | `Batch.reserve` stops the batch for budget only when the next launch would pass the cap. | A batch stops with budget left and gives a partial, biased sample. |

## Run it

From the repository root:

```sh
uv run .agents/skills/verify-eval-budget/scripts/check.py
```

It needs `uv` and nothing else (its PEP 723 header pulls `hypothesis`). It takes
about 10 seconds and exits 0 only when all three stages pass:

1. **Stage 1 (Exhaustive BFS on real code):** Explores every reachable state
   for 2 workers, 2 runs, 1 kill-and-resume, caps `{1, 4, 5}`, stop amount `2`,
   known cost `1`, and all four launch ends (`known`, `unknown`, `apiError`,
   `started`). Every step runs directly on real `run_eval` objects and temporary
   directories (3,141 states, 6,586 real transitions). Both `CapSafe` and
   `NoFalseStop` must hold in every state.
2. **Stage 2 (Hypothesis `RuleBasedStateMachine` on real code):** Runs a
   derandomized, seeded stateful search directly on real `run_eval` for the
   larger bound of 3 workers, 3 runs, 2 kills-and-resumes, caps `{1..8}`, stop
   amount `2`, and known cost `1` (250 examples). A reach probe fails the check
   if any lifecycle action, launch end, cap value, 3-worker concurrency, or
   resume with stale directories does not fire.
3. **Stage 3 (Real-code mutants):** Loads fresh copies of `run_eval.py` and
   injects both historical bugs directly into the Python code, so each rule is
   proved able to fail:
   - `in-flight-counter` (the code before `3df0eca`: tracks an integer
     `in_flight` count without skipping `active` in `spend()`) must break
     `NoFalseStop`.
   - `move-aside-in-prepare` (the code before `9fb690e`: moves stale run
     folders aside in `prepare()` outside `Batch.lock` instead of in
     `Batch.reserve()`) must break `CapSafe`.

`--no-mutants` skips stage 3.

## Read a result

`scripts/check.py` prints the broken rule and the shortest failing action path
for any failure in stage 1 or stage 3, and prints the shrunk failing trace for
any failure in stage 2.

## How it drives the real code

This is not a separate hand model. `scripts/check.py` loads
`evals/skills/run_eval.py` directly, stubs only `skill_eval.materialize` to
create the run folder (`mkdir(exist_ok=False)`), and executes every lifecycle
step against real temporary `--out` directories:

| Action | Real code executed | Lock |
| --- | --- | --- |
| `Reserve(w, r)` | `finished(run)`, then `Batch.reserve(run)`: move any stale folder to `interrupted/`, call `spend`, check cap, add to `active` | `Batch.lock` inside `reserve` |
| `Prepare(w)` | `prepare(out, item, args)` (creating the run folder through stubbed `materialize`) | none |
| `LaunchStart(w)` | first `save_json` of `run.json`, with `cost_usd` null | none |
| `LaunchEnd(w, end)` | final `save_json` of `run.json` (`started` leaves the initial record in place, as when `launch` raises) | none |
| `Release(w)` | `Batch.release(run, record)` using `run.json`, or the stand-in error record from `execute.one`'s `except` branch | `Batch.lock` |
| `Resume` | process dies at any step; a new `Batch` is constructed from the same `--out` directory on disk | none |

The checker computes `TrueWorst` independently from its own attempt ledger and
a direct disk scan of `runs/` and `interrupted/`, without calling
`run_eval.spend`, so a bug in `spend` or silent folder deletion cannot hide
itself. It also asserts that `stop.json` on disk matches `Batch.stop`.

Assumptions: a launch costs at most the stop amount (`launch_argv` passes it as
`--max-cost-usd`). Workers take plan items in any order, which includes the
thread pool's order.

## Bounds

- Stage 1 (exhaustive BFS): 2 workers, 2 runs, 1 restart, caps `{1, 4, 5}`,
  stop amount `2`, known cost `1`, all four launch ends. 3,141 states and 6,586
  real transitions.
- Stage 2 (Hypothesis stateful search): 3 workers, 3 runs, 2 restarts, caps
  `{1..8}`, stop amount `2`, known cost `1`, all four launch ends.
- Not covered: `canary`, `violations` in a record, a known cost with an
  `error` (it only counts toward the errors stop), `prepare` raising, a cost
  over the stop amount, and the external `claude plugin eval` subprocess itself
  (the checker writes `run.json` through `save_json` in its place).

## Coverage

`Batch.reserve`, `Batch.release`, `Batch.halt`, `Batch.__init__`, `spend`,
`finished`, `prepare`, `save_json`, `run_dir`, and the `execute.one` control
flow in `evals/skills/run_eval.py`. The `run.json` fields read: `cost_usd`,
`ended_at`, `api_error`, `error`.

Sync commit: `0db1bb7`. At that commit the check describes the code.

## When a change touches the covered code

1. Run the check before and after the change.
2. When stage 1 or stage 2 fails, read the printed action trace. Every step ran
   directly on `evals/skills/run_eval.py`, so it is a bug in the change or an
   intended behavior change.
3. When the change is intended (for example, a new `run.json` field or
   lifecycle step), update the harness in `scripts/check.py` and the action
   table above in the same change.
4. Never weaken `CapSafe`, weaken `NoFalseStop`, or remove a mutant only to
   make the check pass.
5. After you confirm that the check describes the code, set the sync commit
   above to the commit you checked.

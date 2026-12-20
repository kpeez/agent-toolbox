#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["hypothesis>=6.100"]
# ///
"""Verify the eval-batch budget in evals/skills/run_eval.py directly on real code.

Checks two invariants against an independent worst-case spend oracle:
  CapSafe     - TrueWorst <= cap in every reachable state.
  NoFalseStop - Batch.reserve halts for budget only when TrueWorst + Stop > cap.

Runs three stages directly against evals/skills/run_eval.py (Batch, finished,
prepare, spend, save_json, run_dir; stubbing only skill_eval.materialize):

1. Exhaustive BFS: 2 workers, 2 runs, 1 restart, caps {1, 4, 5}, all 4 launch
   ends (known, unknown, apiError, started). Every reachable state and
   transition runs on real run_eval objects and temporary directories.
2. Hypothesis RuleBasedStateMachine: 3 workers, 3 runs, 2 restarts, caps
   {1..8}, Stop=2, Cost=1, derandomized/seeded, directly on real run_eval, with
   a reach probe confirming every lifecycle action and stale-dir resume fires.
3. Real-code mutants: injects both historical bugs directly into fresh copies
   of run_eval (in-flight-counter -> breaks NoFalseStop; move-aside-in-prepare
   -> breaks CapSafe) and checks that each breaks its target invariant.

Exit 0 only when all stages pass. Use --no-mutants to skip stage 3.
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import secrets
import shutil
import sys
import tempfile
import time
from collections import Counter, deque
from dataclasses import dataclass
from pathlib import Path

from hypothesis import HealthCheck, settings
from hypothesis import strategies as st
from hypothesis.configuration import set_hypothesis_home_dir
from hypothesis.stateful import (
    RuleBasedStateMachine,
    initialize,
    invariant,
    precondition,
    rule,
    run_state_machine_as_test,
)

SKILL = Path(__file__).resolve().parent.parent
REPO = SKILL.parent.parent.parent
RUN_EVAL_PATH = REPO / "evals" / "skills" / "run_eval.py"

STOP_USD = 2.0
COST_USD = 1.0
ENDS = ("known", "unknown", "apiError", "started")

# Stage 1 (exhaustive direct-to-real-code BFS) bounds.
BFS_WORKERS = ("w1", "w2")
BFS_RUNS = ("r1", "r2")
BFS_CAPS = (1, 4, 5)
BFS_MAX_RESTARTS = 1

# Stage 2 (Hypothesis stateful exploration on real code) bounds.
HYP_WORKERS = ("w1", "w2", "w3")
HYP_RUNS = ("r1", "r2", "r3")
HYP_CAPS = (1, 2, 3, 4, 5, 6, 7, 8)
HYP_MAX_RESTARTS = 2
HYP_MAX_EXAMPLES = 250
HYP_MAX_STEPS = 30

RECORDS = {
    "started": {"started_at": "t", "cost_usd": None, "error": None},
    "known": {"started_at": "t", "cost_usd": COST_USD, "error": None, "ended_at": "t"},
    "unknown": {
        "started_at": "t",
        "cost_usd": None,
        "error": "no plugin-eval result",
        "ended_at": "t",
    },
    "apiError": {
        "started_at": "t",
        "cost_usd": COST_USD,
        "error": None,
        "ended_at": "t",
        "api_error": "overloaded",
    },
}
REASONS = {
    "budget": "budget: test",
    "cost": "r: cost None is unknown or over $2",
    "errors": "3 runs in a row ended with an error",
}
ASIDE_KNOWN_JSON = json.dumps({"cost_usd": COST_USD})
ASIDE_UNKNOWN_JSON = json.dumps({"cost_usd": None})
STOP_JSON = {k: json.dumps({"at": "t", "reason": v}) for k, v in REASONS.items()}


def materialize(args):
    Path(args.output).mkdir(exist_ok=False)


def load_run_eval(name: str = "run_eval_under_test"):
    spec = importlib.util.spec_from_file_location(name, RUN_EVAL_PATH)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    mod.se.materialize = materialize
    return mod


def item(run_name: str) -> dict:
    return {"case": run_name, "arm": "hook-on", "repeat": 1}


def record_status(rec: dict | None) -> str:
    if rec is None:
        return "none"
    if not rec.get("ended_at"):
        return "started"
    if rec.get("api_error"):
        return "apiError"
    if rec.get("cost_usd") is not None:
        return "known"
    return "unknown"


def status_value(status: str) -> float:
    if status in ("known", "apiError"):
        return COST_USD
    if status in ("started", "unknown"):
        return STOP_USD
    return 0.0


def stop_kind(stop_obj: dict | None) -> str:
    if not stop_obj:
        return "none"
    reason = stop_obj.get("reason", "")
    if reason.startswith("budget"):
        return "budget"
    if "in a row" in reason:
        return "errors"
    return "cost"


def independent_disk_worst(
    mod, out: Path, runs: tuple[str, ...], pc: dict[str, str], job: dict[str, str | None]
) -> float:
    """Compute TrueWorst directly from disk + worker phases without calling run_eval.spend."""
    holders = {w for w, phase in pc.items() if phase != "idle"}
    owned = {job[w] for w, phase in pc.items() if phase in ("launched", "ended")}
    total = 0.0
    interrupted = out / "interrupted"
    if interrupted.exists():
        for child in interrupted.iterdir():
            path = child / "run.json"
            if path.is_file():
                cost = json.loads(path.read_text(encoding="utf-8")).get("cost_usd")
                total += (
                    float(cost)
                    if isinstance(cost, (int, float)) and not isinstance(cost, bool)
                    else STOP_USD
                )
    for r in runs:
        if r in owned:
            continue
        path = mod.run_dir(out, item(r)) / "run.json"
        if path.is_file():
            cost = json.loads(path.read_text(encoding="utf-8")).get("cost_usd")
            total += (
                float(cost)
                if isinstance(cost, (int, float)) and not isinstance(cost, bool)
                else STOP_USD
            )
    return total + STOP_USD * len(holders)


def check_invariants(
    out: Path,
    batch,
    pc: dict[str, str],
    settled_worst: float,
    disk_worst: float,
    cap: float,
) -> list[tuple[str, str]]:
    """Return list of (invariant_name, detail) violations for the current state."""
    violations: list[tuple[str, str]] = []
    holders = {w for w, phase in pc.items() if phase != "idle"}
    ledger_worst = settled_worst + STOP_USD * len(holders)
    if ledger_worst != disk_worst:
        violations.append(
            (
                "CapSafe",
                f"accounting drift: ledger TrueWorst={ledger_worst} != disk TrueWorst={disk_worst}",
            )
        )
    worst = max(ledger_worst, disk_worst)
    if worst > cap:
        violations.append(("CapSafe", f"TrueWorst={worst} > cap={cap}"))
    stop_exists = (out / "stop.json").is_file()
    if stop_exists != (batch.stop is not None):
        violations.append(
            (
                "StopFileSync",
                f"stop.json exists={stop_exists} != (batch.stop is not None)={batch.stop is not None}",
            )
        )
    return violations


# --- Stage 1: Exhaustive direct-to-real-code BFS ----------------------------


@dataclass(frozen=True)
class BfsState:
    cap: int
    record: tuple[tuple[str, str], ...]
    dirs: frozenset[str]
    aside_known: int
    aside_unknown: int
    pc: tuple[tuple[str, str], ...]
    job: tuple[tuple[str, str | None], ...]
    todo: frozenset[str]
    stop: str
    failures: int
    restarts: int
    batch_active: frozenset[str]
    batch_in_flight: int
    settled_worst: int

    def pc_dict(self) -> dict[str, str]:
        return dict(self.pc)

    def job_dict(self) -> dict[str, str | None]:
        return dict(self.job)

    def record_dict(self) -> dict[str, str]:
        return dict(self.record)


def clear_out(
    run_dirs: dict[str, Path],
    run_jsons: dict[str, Path],
    interrupted: Path,
    stop_file: Path,
) -> None:
    for r, run in run_dirs.items():
        if run.exists():
            rec = run_jsons[r]
            if rec.exists():
                rec.unlink()
            try:
                run.rmdir()
            except OSError:
                shutil.rmtree(run)
    if interrupted.exists():
        for child in interrupted.iterdir():
            rec = child / "run.json"
            if rec.exists():
                rec.unlink()
            try:
                child.rmdir()
            except OSError:
                shutil.rmtree(child)
    if stop_file.exists():
        stop_file.unlink()


def build_from_state(
    mod,
    out: Path,
    s: BfsState,
    runs: tuple[str, ...],
    run_dirs: dict[str, Path],
    run_jsons: dict[str, Path],
    record_json: dict[str, dict[str, str]],
    interrupted: Path,
    stop_file: Path,
):
    clear_out(run_dirs, run_jsons, interrupted, stop_file)
    rec_map = s.record_dict()
    for r in runs:
        status = rec_map[r]
        if status != "none" or r in s.dirs:
            run = run_dirs[r]
            run.mkdir(parents=True, exist_ok=True)
            if status != "none":
                run_jsons[r].write_text(record_json[r][status], encoding="utf-8")
    aside_count = s.aside_known // int(COST_USD)
    if aside_count or s.aside_unknown:
        interrupted.mkdir(exist_ok=True)
        for idx in range(aside_count):
            folder = interrupted / f"k-{idx}"
            folder.mkdir()
            (folder / "run.json").write_text(ASIDE_KNOWN_JSON, encoding="utf-8")
        for idx in range(s.aside_unknown):
            folder = interrupted / f"u-{idx}"
            folder.mkdir()
            (folder / "run.json").write_text(ASIDE_UNKNOWN_JSON, encoding="utf-8")
    if s.stop != "none":
        stop_file.write_text(STOP_JSON[s.stop], encoding="utf-8")
    batch = mod.Batch(out, {"per_run_stop_usd": STOP_USD}, float(s.cap))
    if hasattr(batch, "in_flight"):
        batch.in_flight = s.batch_in_flight
    else:
        batch.active = {run_dirs[r] for r in s.batch_active}
    batch.failures = s.failures
    return batch


def observe_state(
    batch,
    runs: tuple[str, ...],
    run_dirs: dict[str, Path],
    run_jsons: dict[str, Path],
    path_to_run: dict[Path, str],
    interrupted: Path,
    pc: dict[str, str],
    job: dict[str, str | None],
    todo: frozenset[str],
    cap: int,
    restarts: int,
    settled_worst: int,
) -> tuple[BfsState, float]:
    records = []
    dirs = set()
    holders = {w for w, phase in pc.items() if phase != "idle"}
    owned = {job[w] for w, phase in pc.items() if phase in ("launched", "ended")}
    disk_total = 0.0
    for r in runs:
        run = run_dirs[r]
        if run.exists():
            dirs.add(r)
            path = run_jsons[r]
            if path.is_file():
                rec = json.loads(path.read_text(encoding="utf-8"))
                st_name = record_status(rec)
                records.append((r, st_name))
                if r not in owned:
                    cost = rec.get("cost_usd")
                    disk_total += (
                        float(cost)
                        if isinstance(cost, (int, float)) and not isinstance(cost, bool)
                        else STOP_USD
                    )
            else:
                records.append((r, "none"))
        else:
            records.append((r, "none"))
    known, unknown = 0, 0
    if interrupted.exists():
        for child in interrupted.iterdir():
            path = child / "run.json"
            if path.is_file():
                cost = json.loads(path.read_text(encoding="utf-8")).get("cost_usd")
                if isinstance(cost, (int, float)) and not isinstance(cost, bool):
                    known += int(cost)
                    disk_total += float(cost)
                else:
                    unknown += 1
                    disk_total += STOP_USD
    disk_worst = disk_total + STOP_USD * len(holders)
    if hasattr(batch, "in_flight"):
        batch_active = frozenset()
        batch_in_flight = int(batch.in_flight)
    else:
        batch_active = frozenset(path_to_run[p] for p in batch.active)
        batch_in_flight = 0
    return (
        BfsState(
            cap=cap,
            record=tuple(records),
            dirs=frozenset(dirs),
            aside_known=known,
            aside_unknown=unknown,
            pc=tuple((w, pc[w]) for w in sorted(pc)),
            job=tuple((w, job[w]) for w in sorted(job)),
            todo=todo,
            stop=stop_kind(batch.stop),
            failures=batch.failures,
            restarts=restarts,
            batch_active=batch_active,
            batch_in_flight=batch_in_flight,
            settled_worst=settled_worst,
        ),
        disk_worst,
    )


def bfs_actions(s: BfsState, workers: tuple[str, ...], max_restarts: int):
    pc = s.pc_dict()
    for w in workers:
        phase = pc[w]
        if phase == "idle":
            for r in sorted(s.todo):
                yield ("Reserve", w, r)
        elif phase == "reserved":
            yield ("Prepare", w)
        elif phase == "prepared":
            yield ("LaunchStart", w)
        elif phase == "launched":
            for end in ENDS:
                yield ("LaunchEnd", w, end)
        elif phase == "ended":
            yield ("Release", w)
    if s.restarts < max_restarts:
        yield ("Resume",)


def format_action(action: tuple) -> str:
    kind = action[0]
    if kind == "Reserve":
        return f"Reserve({action[1]}, {action[2]})"
    if kind == "LaunchEnd":
        return f"LaunchEnd({action[1]}, {action[2]})"
    if kind == "Resume":
        return "Resume"
    return f"{kind}({action[1]})"


def bfs_step(
    mod,
    out: Path,
    s: BfsState,
    action: tuple,
    runs: tuple[str, ...],
    run_dirs: dict[str, Path],
    run_jsons: dict[str, Path],
    path_to_run: dict[Path, str],
    record_json: dict[str, dict[str, str]],
    interrupted: Path,
    stop_file: Path,
):
    """Run one action on real run_eval + temp dir; return (next_state, violations)."""
    batch = build_from_state(
        mod, out, s, runs, run_dirs, run_jsons, record_json, interrupted, stop_file
    )
    pc = s.pc_dict()
    job = s.job_dict()
    todo = s.todo
    restarts = s.restarts
    settled_worst = s.settled_worst
    violations: list[tuple[str, str]] = []
    kind = action[0]

    if kind == "Reserve":
        _, w, r = action
        run = run_dirs[r]
        todo = todo - {r}
        if not mod.finished(run):
            stop_before = batch.stop
            holders_before = {v for v, p in pc.items() if p != "idle"}
            tw_before = settled_worst + STOP_USD * len(holders_before)
            reserved = batch.reserve(run)
            if reserved:
                pc[w] = "reserved"
                job[w] = r
            elif stop_before is None:
                reason = (batch.stop or {}).get("reason", "")
                if not batch.stop or not reason.startswith("budget"):
                    violations.append(
                        (
                            "NoFalseStop",
                            f"reserve refused without budget stop: batch.stop={batch.stop!r}",
                        )
                    )
                elif tw_before + STOP_USD <= s.cap:
                    violations.append(
                        (
                            "NoFalseStop",
                            f"false budget stop: TrueWorst({tw_before}) + Stop({STOP_USD}) <= cap({s.cap})",
                        )
                    )
    elif kind == "Prepare":
        _, w = action
        mod.prepare(out, item(job[w]), argparse.Namespace(corpus=None, runtime=None))
        pc[w] = "prepared"
    elif kind == "LaunchStart":
        _, w = action
        r = job[w]
        mod.save_json(run_jsons[r], {"run": str(run_dirs[r]), **RECORDS["started"]})
        pc[w] = "launched"
    elif kind == "LaunchEnd":
        _, w, end = action
        r = job[w]
        if end != "started":
            mod.save_json(run_jsons[r], {"run": str(run_dirs[r]), **RECORDS[end]})
        pc[w] = "ended"
    elif kind == "Release":
        _, w = action
        r = job[w]
        run = run_dirs[r]
        rec = json.loads(run_jsons[r].read_text(encoding="utf-8"))
        end_status = record_status(rec)
        if not rec.get("ended_at"):
            rec = {"run": str(run), "cost_usd": None, "error": "runner failed"}
        batch.release(run, rec)
        pc[w] = "idle"
        job[w] = None
        settled_worst += int(status_value(end_status))
    elif kind == "Resume":
        rec_map = s.record_dict()
        for w, phase in pc.items():
            if phase in ("launched", "ended"):
                settled_worst += int(status_value(rec_map[job[w]]))
        batch = mod.Batch(out, {"per_run_stop_usd": STOP_USD}, float(s.cap))
        pc = {w: "idle" for w in pc}
        job = {w: None for w in job}
        todo = frozenset(runs)
        restarts += 1
    else:
        raise AssertionError(f"unknown action: {action!r}")

    nxt, disk_worst = observe_state(
        batch,
        runs,
        run_dirs,
        run_jsons,
        path_to_run,
        interrupted,
        pc,
        job,
        todo,
        s.cap,
        restarts,
        settled_worst,
    )
    violations.extend(
        check_invariants(out, batch, pc, float(settled_worst), disk_worst, float(s.cap))
    )
    return nxt, violations


def explore_bfs(
    mod,
    *,
    workers: tuple[str, ...] = BFS_WORKERS,
    runs: tuple[str, ...] = BFS_RUNS,
    caps: tuple[int, ...] = BFS_CAPS,
    max_restarts: int = BFS_MAX_RESTARTS,
    stop_on: str | None = None,
):
    """Exhaustive BFS directly on real run_eval + temp dirs."""
    starts = [
        BfsState(
            cap=cap,
            record=tuple((r, "none") for r in runs),
            dirs=frozenset(),
            aside_known=0,
            aside_unknown=0,
            pc=tuple((w, "idle") for w in workers),
            job=tuple((w, None) for w in workers),
            todo=frozenset(runs),
            stop="none",
            failures=0,
            restarts=0,
            batch_active=frozenset(),
            batch_in_flight=0,
            settled_worst=0,
        )
        for cap in caps
    ]
    seen: set[BfsState] = set(starts)
    queue: deque[tuple[BfsState, list[str]]] = deque(
        (s, [f"Init(cap={s.cap})"]) for s in starts
    )
    broken: dict[str, tuple[list[str], str]] = {}
    transitions = 0

    with tempfile.TemporaryDirectory(prefix="verify-eval-budget-bfs-") as tmp:
        out = Path(tmp) / "out"
        out.mkdir()
        run_dirs = {r: mod.run_dir(out, item(r)) for r in runs}
        run_jsons = {r: run_dirs[r] / "run.json" for r in runs}
        path_to_run = {p: r for r, p in run_dirs.items()}
        record_json = {
            r: {
                st_name: json.dumps({"run": str(run_dirs[r]), **rec})
                for st_name, rec in RECORDS.items()
            }
            for r in runs
        }
        interrupted = out / "interrupted"
        stop_file = out / "stop.json"
        while queue:
            state, path = queue.popleft()
            for action in bfs_actions(state, workers, max_restarts):
                transitions += 1
                new_path = [*path, format_action(action)]
                try:
                    nxt, violations = bfs_step(
                        mod,
                        out,
                        state,
                        action,
                        runs,
                        run_dirs,
                        run_jsons,
                        path_to_run,
                        record_json,
                        interrupted,
                        stop_file,
                    )
                except Exception as error:
                    violations = [("Crash", f"{error!r}")]
                    nxt = None
                for inv_name, detail in violations:
                    if inv_name not in broken:
                        broken[inv_name] = (new_path, detail)
                        if inv_name == stop_on:
                            return broken, len(seen), transitions
                if nxt is not None and nxt not in seen:
                    seen.add(nxt)
                    queue.append((nxt, new_path))

    return broken, len(seen), transitions


# --- Stage 2: Hypothesis RuleBasedStateMachine on real run_eval -------------


def run_hypothesis_stage(
    mod,
    *,
    workers: tuple[str, ...] = HYP_WORKERS,
    runs: tuple[str, ...] = HYP_RUNS,
    caps: tuple[int, ...] = HYP_CAPS,
    max_restarts: int = HYP_MAX_RESTARTS,
    max_examples: int = HYP_MAX_EXAMPLES,
    max_steps: int = HYP_MAX_STEPS,
    check_reach: bool = True,
):
    """Run seeded Hypothesis RuleBasedStateMachine directly against real run_eval."""
    reach: Counter[str] = Counter()
    caps_seen: set[int] = set()

    class EvalBudgetMachine(RuleBasedStateMachine):
        def __init__(self):
            super().__init__()
            self.tmp: tempfile.TemporaryDirectory | None = None
            self.out: Path | None = None
            self.batch = None
            self.cap = 0
            self.pc: dict[str, str] = {}
            self.job: dict[str, str | None] = {}
            self.todo: set[str] = set()
            self.restarts = 0
            self.settled_worst = 0.0
            self.last_written: dict[str, str] = {}
            self.false_stop: str | None = None
            self.trace: list[str] = []

        @initialize(cap=st.sampled_from(caps))
        def init_batch(self, cap: int):
            self.tmp = tempfile.TemporaryDirectory(prefix="verify-eval-budget-hyp-")
            self.out = Path(self.tmp.name)
            self.cap = cap
            caps_seen.add(cap)
            self.batch = mod.Batch(self.out, {"per_run_stop_usd": STOP_USD}, float(cap))
            self.pc = {w: "idle" for w in workers}
            self.job = {w: None for w in workers}
            self.todo = set(runs)
            self.restarts = 0
            self.settled_worst = 0.0
            self.last_written = {r: "none" for r in runs}
            self.false_stop = None
            self.trace = [f"Init(cap={cap})"]
            reach["traces"] += 1

        def teardown(self):
            if self.tmp is not None:
                self.tmp.cleanup()
                self.tmp = None

        def _fail(self, msg: str):
            raise AssertionError(f"{msg} | trace: {' -> '.join(self.trace)}")

        @precondition(
            lambda self: any(p == "idle" for p in self.pc.values()) and bool(self.todo)
        )
        @rule(
            w_idx=st.integers(0, len(workers) - 1),
            r_idx=st.integers(0, len(runs) - 1),
        )
        def reserve(self, w_idx: int, r_idx: int):
            idle = [w for w in workers if self.pc[w] == "idle"]
            todo = sorted(self.todo)
            w = idle[w_idx % len(idle)]
            r = todo[r_idx % len(todo)]
            self.trace.append(f"Reserve({w}, {r})")
            run = mod.run_dir(self.out, item(r))
            self.todo.remove(r)
            if mod.finished(run):
                reach["reserve_skip_finished"] += 1
                return
            stop_before = self.batch.stop
            stale_before = run.exists()
            stale_json_before = (run / "run.json").is_file()
            holders_before = {v for v, p in self.pc.items() if p != "idle"}
            tw_before = self.settled_worst + STOP_USD * len(holders_before)
            reserved = self.batch.reserve(run)
            if reserved:
                self.pc[w] = "reserved"
                self.job[w] = r
                reach["reserve_ok"] += 1
                if stale_before and not run.exists():
                    reach["reserve_moved_stale"] += 1
                if stale_json_before and not run.exists():
                    reach["reserve_moved_stale_json"] += 1
                holders_now = sum(1 for p in self.pc.values() if p != "idle")
                if holders_now >= 3:
                    reach["concurrent_3"] += 1
            elif stop_before is None:
                reason = (self.batch.stop or {}).get("reason", "")
                reach["reserve_budget_stop"] += 1
                if not self.batch.stop or not reason.startswith("budget"):
                    self.false_stop = (
                        f"NoFalseStop: refused without budget stop ({self.batch.stop!r})"
                    )
                elif tw_before + STOP_USD <= self.cap:
                    self.false_stop = (
                        f"NoFalseStop: TrueWorst({tw_before}) + Stop({STOP_USD}) <= cap({self.cap})"
                    )
            else:
                reach["reserve_skip_stopped"] += 1

        @precondition(lambda self: any(p == "reserved" for p in self.pc.values()))
        @rule(w_idx=st.integers(0, len(workers) - 1))
        def prepare(self, w_idx: int):
            ready = [w for w in workers if self.pc[w] == "reserved"]
            w = ready[w_idx % len(ready)]
            self.trace.append(f"Prepare({w})")
            mod.prepare(
                self.out,
                item(self.job[w]),
                argparse.Namespace(corpus=None, runtime=None),
            )
            self.pc[w] = "prepared"
            reach["prepare"] += 1

        @precondition(lambda self: any(p == "prepared" for p in self.pc.values()))
        @rule(w_idx=st.integers(0, len(workers) - 1))
        def launch_start(self, w_idx: int):
            ready = [w for w in workers if self.pc[w] == "prepared"]
            w = ready[w_idx % len(ready)]
            r = self.job[w]
            self.trace.append(f"LaunchStart({w})")
            run = mod.run_dir(self.out, item(r))
            mod.save_json(run / "run.json", {"run": str(run), **RECORDS["started"]})
            self.last_written[r] = "started"
            self.pc[w] = "launched"
            reach["launch_start"] += 1

        @precondition(lambda self: any(p == "launched" for p in self.pc.values()))
        @rule(w_idx=st.integers(0, len(workers) - 1), end=st.sampled_from(ENDS))
        def launch_end(self, w_idx: int, end: str):
            ready = [w for w in workers if self.pc[w] == "launched"]
            w = ready[w_idx % len(ready)]
            r = self.job[w]
            self.trace.append(f"LaunchEnd({w}, {end})")
            run = mod.run_dir(self.out, item(r))
            if end != "started":
                mod.save_json(run / "run.json", {"run": str(run), **RECORDS[end]})
            self.last_written[r] = end
            self.pc[w] = "ended"
            reach[f"launch_end_{end}"] += 1

        @precondition(lambda self: any(p == "ended" for p in self.pc.values()))
        @rule(w_idx=st.integers(0, len(workers) - 1))
        def release(self, w_idx: int):
            ready = [w for w in workers if self.pc[w] == "ended"]
            w = ready[w_idx % len(ready)]
            r = self.job[w]
            self.trace.append(f"Release({w})")
            run = mod.run_dir(self.out, item(r))
            rec = json.loads((run / "run.json").read_text(encoding="utf-8"))
            end_status = record_status(rec)
            if not rec.get("ended_at"):
                rec = {"run": str(run), "cost_usd": None, "error": "runner failed"}
            self.batch.release(run, rec)
            self.pc[w] = "idle"
            self.job[w] = None
            self.settled_worst += status_value(end_status)
            reach[f"release_{end_status}"] += 1

        @precondition(lambda self: self.restarts < max_restarts)
        @rule()
        def resume(self):
            self.trace.append("Resume")
            had_stale = any(
                mod.run_dir(self.out, item(r)).exists()
                and not mod.finished(mod.run_dir(self.out, item(r)))
                for r in runs
            )
            for w, phase in self.pc.items():
                if phase in ("launched", "ended"):
                    self.settled_worst += status_value(self.last_written[self.job[w]])
            self.batch = mod.Batch(
                self.out, {"per_run_stop_usd": STOP_USD}, float(self.cap)
            )
            self.pc = {w: "idle" for w in workers}
            self.job = {w: None for w in workers}
            self.todo = set(runs)
            self.restarts += 1
            reach["resume"] += 1
            if had_stale:
                reach["resume_with_stale_dir"] += 1

        @precondition(
            lambda self: not self.todo
            and all(p == "idle" for p in self.pc.values())
            and self.restarts >= max_restarts
        )
        @rule()
        def done(self):
            reach["done"] += 1

        @invariant()
        def invariants_hold(self):
            if self.false_stop is not None:
                self._fail(self.false_stop)
            disk_worst = independent_disk_worst(mod, self.out, runs, self.pc, self.job)
            violations = check_invariants(
                self.out,
                self.batch,
                self.pc,
                self.settled_worst,
                disk_worst,
                float(self.cap),
            )
            if violations:
                name, detail = violations[0]
                self._fail(f"{name}: {detail}")

    with tempfile.TemporaryDirectory(prefix="verify-eval-budget-hyp-home-") as hyp_home:
        set_hypothesis_home_dir(hyp_home)
        run_state_machine_as_test(
            EvalBudgetMachine,
            settings=settings(
                max_examples=max_examples,
                stateful_step_count=max_steps,
                derandomize=True,
                database=None,
                deadline=None,
                suppress_health_check=[HealthCheck.too_slow],
            ),
        )

    if check_reach:
        required = (
            "reserve_ok",
            "reserve_budget_stop",
            "reserve_skip_finished",
            "reserve_moved_stale",
            "reserve_moved_stale_json",
            "prepare",
            "launch_start",
            "release_known",
            "release_unknown",
            "release_apiError",
            "release_started",
            "resume",
            "resume_with_stale_dir",
            "concurrent_3",
        )
        missing = [name for name in required if reach[name] == 0]
        if caps_seen != set(caps):
            missing.append(f"caps({sorted(set(caps) - caps_seen)})")
        if missing:
            raise AssertionError(f"Hypothesis reach probe missed: {', '.join(missing)}")

    return reach, sorted(caps_seen)


# --- Stage 3: Real-code mutants (historical bugs) ---------------------------


def mutate_in_flight_counter(mod):
    """Pre-3df0eca: track integer in_flight and omit active skip in spend()."""
    base = mod.Batch

    class CounterBatch(base):
        def __init__(self, out, runtime, max_total_usd):
            super().__init__(out, runtime, max_total_usd)
            self.in_flight = 0

        def reserve(self, run):
            stop_usd = self.runtime["per_run_stop_usd"]
            with self.lock:
                if self.stop:
                    return False
                if run.exists():
                    aside = (
                        self.out
                        / "interrupted"
                        / f"{'-'.join(run.relative_to(self.out).parts[1:])}-{secrets.token_hex(3)}"
                    )
                    aside.parent.mkdir(parents=True, exist_ok=True)
                    run.rename(aside)
                worst = (
                    mod.spend(self.out, stop_usd)["worst_case_usd"]
                    + (self.in_flight + 1) * stop_usd
                )
                if worst > self.max_total:
                    self.halt(
                        f"budget: worst case ${worst:.2f} with the next launch is over ${self.max_total:.2f}"
                    )
                    return False
                self.in_flight += 1
                return True

        def release(self, run, record):
            with self.lock:
                self.in_flight -= 1
            super().release(run, record)

    mod.Batch = CounterBatch


def mutate_move_aside_in_prepare(mod):
    """Pre-9fb690e: move stale run folder aside in prepare() outside Batch.lock."""
    base = mod.Batch
    orig_prepare = mod.prepare

    class LateMoveBatch(base):
        def reserve(self, run):
            stop_usd = self.runtime["per_run_stop_usd"]
            with self.lock:
                if self.stop:
                    return False
                worst = (
                    mod.spend(self.out, stop_usd, self.active)["worst_case_usd"]
                    + (len(self.active) + 1) * stop_usd
                )
                if worst > self.max_total:
                    self.halt(
                        f"budget: worst case ${worst:.2f} with the next launch is over ${self.max_total:.2f}"
                    )
                    return False
                self.active.add(run)
                return True

    def late_prepare(out, run_item, args):
        run = mod.run_dir(out, run_item)
        if run.exists():
            aside = (
                out
                / "interrupted"
                / f"{run_item['case']}-{run_item['arm']}-r{run_item['repeat']}-{secrets.token_hex(3)}"
            )
            aside.parent.mkdir(parents=True, exist_ok=True)
            run.rename(aside)
        return orig_prepare(out, run_item, args)

    mod.Batch = LateMoveBatch
    mod.prepare = late_prepare


MUTANTS = (
    ("in-flight-counter", mutate_in_flight_counter, "NoFalseStop", "3df0eca"),
    ("move-aside-in-prepare", mutate_move_aside_in_prepare, "CapSafe", "9fb690e"),
)


def main() -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument(
        "--no-mutants", action="store_true", help="skip stage 3 real-code mutants"
    )
    args = parser.parse_args()

    t0 = time.perf_counter()
    ok = True
    real_mod = load_run_eval("run_eval_real")

    # Stage 1: Exhaustive direct-to-real-code BFS.
    t1 = time.perf_counter()
    broken, states, transitions = explore_bfs(real_mod)
    dt1 = time.perf_counter() - t1
    if broken:
        ok = False
        for inv_name, (path, detail) in broken.items():
            print(f"FAIL stage 1 BFS: {inv_name} breaks ({detail}) [{dt1:.2f}s]")
            print(f"  shortest path: {' -> '.join(path)}")
    else:
        print(
            f"PASS stage 1 BFS: CapSafe and NoFalseStop hold "
            f"({states} states, {transitions} real transitions, {dt1:.2f}s)"
        )

    # Stage 2: Seeded Hypothesis RuleBasedStateMachine on real run_eval.
    t2 = time.perf_counter()
    try:
        reach, caps_seen = run_hypothesis_stage(real_mod)
        dt2 = time.perf_counter() - t2
        summary = ", ".join(
            f"{k}={reach[k]}"
            for k in (
                "reserve_ok",
                "reserve_budget_stop",
                "reserve_skip_finished",
                "reserve_moved_stale",
                "reserve_moved_stale_json",
                "prepare",
                "launch_start",
                "release_known",
                "release_unknown",
                "release_apiError",
                "release_started",
                "resume",
                "resume_with_stale_dir",
                "concurrent_3",
            )
        )
        print(
            f"PASS stage 2 Hypothesis: CapSafe and NoFalseStop hold "
            f"({HYP_MAX_EXAMPLES} examples, {reach['traces']} traces, caps={caps_seen}, {dt2:.2f}s)"
        )
        print(f"  reach: {summary}")
    except Exception as error:
        dt2 = time.perf_counter() - t2
        ok = False
        print(f"FAIL stage 2 Hypothesis: {error} [{dt2:.2f}s]")

    # Stage 3: Real-code mutants.
    if not args.no_mutants:
        for name, mutate, expected_rule, fix_commit in MUTANTS:
            tm = time.perf_counter()
            mutant_mod = load_run_eval(f"run_eval_mutant_{name.replace('-', '_')}")
            mutate(mutant_mod)
            m_broken, m_states, m_trans = explore_bfs(mutant_mod, stop_on=expected_rule)
            dtm = time.perf_counter() - tm
            if expected_rule in m_broken:
                path, detail = m_broken[expected_rule]
                print(
                    f"PASS stage 3 mutant {name}: {expected_rule} breaks, as before {fix_commit} "
                    f"({m_states} states, {m_trans} transitions, {dtm:.2f}s)"
                )
                print(f"  shortest path: {' -> '.join(path)} ({detail})")
            else:
                ok = False
                found = ", ".join(m_broken) if m_broken else "none"
                print(
                    f"FAIL stage 3 mutant {name}: {expected_rule} should break, as before {fix_commit}, "
                    f"but broke={found} ({m_states} states, {dtm:.2f}s)"
                )

    total = time.perf_counter() - t0
    print(f"{'PASS' if ok else 'FAIL'} total ({total:.2f}s)")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())

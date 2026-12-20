#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""Verify the swe pull-request lifecycle with @anomaly/tear and pr_body.ts cross-checks.

Exits 0 only when every run in RUNS gives its expected result (all 6 protocol
invariants hold and all reach probes pass on the current protocol, and each
past bug and mutant breaks the exact invariant it targets) AND every real-code
cross-check against plugins/swe/skills/ship-pr/scripts/pr_body.ts passes.
"""

import argparse
import json
import os
import shutil
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path
from typing import Any

SKILL = Path(__file__).resolve().parent.parent
ROOT = SKILL.parent.parent.parent
TEAR_SUITE = SKILL / "scripts" / "pr-lifecycle.tear.ts"
GUARD_SCRIPT = SKILL / "scripts" / "pr-body-guard.ts"

ALL_RULES = [
    "MergedPatchVerified",
    "DoneOnlyAfterMerge",
    "IssueNeverBackward",
    "DraftUntilLandOrFinalize",
    "ActsWithAuthority",
    "MergeAtFrontier",
]


@dataclass(frozen=True)
class Run:
    test_id: str
    name: str
    kind: str
    rules: list[str]
    runs: int = 300

    @property
    def breaks(self) -> bool:
        return self.kind != "holds"


RUNS = [
    Run(
        "one-pr-two-pushes",
        "current protocol, one PR, every request, two pushes",
        "holds",
        ALL_RULES,
    ),
    Run(
        "stack-three-pinned",
        "current protocol, a stack of three, pinned merges from the bottom, two pushes",
        "holds",
        ALL_RULES,
    ),
    Run(
        "stack-three-bulk-no-push",
        "current protocol, a stack of three, gh stack merge, no push after publish",
        "holds",
        ALL_RULES,
    ),
    Run(
        "one-pr-one-push",
        "current protocol, one PR, every request, one push",
        "holds",
        ALL_RULES,
    ),
    Run(
        "past-bug-stack-merge",
        "98e6ea4: gh stack merge lands a head pushed after the recheck",
        "past bug",
        ["MergedPatchVerified"],
    ),
    Run(
        "past-bug-noise-carry",
        "98e6ea4 + autopilot-full: keeping a verdict across a tests-or-docs push",
        "past bug",
        ["MergedPatchVerified"],
    ),
    Run(
        "past-bug-proactive-publish",
        "c491b05: the proactive ship-pr opens a draft PR with no request",
        "past bug",
        ["ActsWithAuthority"],
    ),
    Run(
        "past-bug-finalize-moves-done",
        "c491b05: Finalize moves the issue to done when it marks the PR ready",
        "past bug",
        ["DoneOnlyAfterMerge"],
    ),
    Run(
        "past-bug-ready-on-request",
        "c57bc85: a request marks a draft ready outside Land and Finalize",
        "past bug",
        ["DraftUntilLandOrFinalize"],
    ),
    Run(
        "mutant-unpinned-merge",
        "mutant: Land merges without --match-head-commit",
        "mutant",
        ["MergedPatchVerified"],
    ),
    Run(
        "mutant-any-verified-merges",
        "mutant: a verified PR above the frontier merges",
        "mutant",
        ["MergeAtFrontier"],
    ),
    Run(
        "mutant-review-after-merge",
        "mutant: Finalize moves the issue to review after the merge",
        "mutant",
        ["IssueNeverBackward"],
    ),
]


def ensure_dependencies() -> None:
    if not shutil.which("bun"):
        raise RuntimeError("bun is required to run @anomaly/tear. Install bun and retry.")
    if (SKILL / "node_modules" / "@anomaly" / "tear").is_dir():
        return
    subprocess.run(
        ["bun", "install", "--frozen-lockfile"],
        cwd=SKILL,
        check=True,
    )


def resolve_tear_bin() -> str:
    res = subprocess.run(
        [
            "bun",
            "-e",
            'import { resolveTearBinaryPath } from "@anomaly/tear"; console.log(resolveTearBinaryPath());',
        ],
        cwd=SKILL,
        check=True,
        capture_output=True,
        text=True,
    )
    binary = res.stdout.strip()
    if not binary or not Path(binary).is_file():
        raise RuntimeError(f"Could not resolve @anomaly/tear binary: {binary!r}")
    return binary


def format_step(step: dict[str, Any]) -> str:
    op = str(step.get("op", "?"))
    if op == "selectRequest":
        return f"selectRequest({step.get('request')})"
    if op == "push":
        return f"push({step.get('pr')},{step.get('pushKind')})"
    if op == "getVerdict":
        return f"getVerdict({step.get('pr')},{step.get('result')})"
    if "pr" in step:
        return f"{op}({step.get('pr')})"
    return op


def run_tear_case(
    run: Run, tear_bin: str, seed: int, runs_override: int | None
) -> tuple[bool, str, list[dict[str, Any]]]:
    trials = runs_override if runs_override is not None else run.runs
    mode_flag = "--plant-bug" if run.breaks else "--fixed"
    env = os.environ.copy()
    env["PBT_FAILURE_DIR"] = "none"
    cmd = [
        tear_bin,
        "test",
        str(TEAR_SUITE),
        "--test",
        run.test_id,
        mode_flag,
        "--runs",
        str(trials),
        "--seed",
        str(seed),
        "--json",
    ]
    res = subprocess.run(cmd, cwd=ROOT, env=env, capture_output=True, text=True, check=False)
    try:
        report = json.loads(res.stdout)
    except json.JSONDecodeError:
        tail = (res.stdout + res.stderr)[-1500:]
        return False, f"tear test failed to emit JSON (exit {res.returncode}):\n{tail}", []

    labels: list[dict[str, Any]] = report.get("labels") or []
    coverage: list[dict[str, Any]] = report.get("coverage") or []
    failure = report.get("failure")

    if not run.breaks:
        unmet = [c for c in coverage if c.get("status") != "met"]
        ok = res.returncode == 0 and report.get("status") == "pass" and not unmet
        if ok:
            met = len(coverage)
            detail = (
                f"{len(run.rules)} rules hold, {report.get('passed')}/{report.get('runs')} trials "
                f"({report.get('totalSteps')} steps), {met}/{met} reach probes met"
            )
            return True, detail, labels
        if failure:
            broken_name = (failure.get("kind") or {}).get("name") or (failure.get("origin") or {}).get("operator")
            path = " -> ".join(format_step(s.get("step", {})) for s in failure.get("steps") or [])
            return False, f"{broken_name} breaks, path: {path}", labels
        if unmet:
            bad = ", ".join(
                f"{c['label']} ({c['percent']:.1f}% < {c['minPercent']}%)" for c in unmet
            )
            return False, f"reach probe(s) unmet: {bad}", labels
        return False, f"unexpected tear exit {res.returncode} (status={report.get('status')})", labels

    expected_rule = run.rules[0]
    expected_op = f"assert:{expected_rule}"
    if res.returncode != 1 or not failure:
        return (
            False,
            f"expected {expected_rule} to break, but status={report.get('status')} (exit {res.returncode})",
            labels,
        )
    actual_op = (failure.get("origin") or {}).get("operator")
    actual_name = (failure.get("kind") or {}).get("name")
    steps = failure.get("steps") or []
    path = " -> ".join(format_step(s.get("step", {})) for s in steps)
    token = failure.get("replayToken", "")
    ok = actual_op == expected_op or actual_name == expected_rule
    if ok:
        detail = (
            f"{expected_rule} breaks (trial {report.get('runs')}, "
            f"shrunk {failure.get('unshrunkSteps')}->{len(steps)} steps), "
            f"path: {path} [replay: {token}]"
        )
    else:
        detail = f"expected {expected_rule}, broke {actual_op or actual_name} instead, path: {path}"
    return ok, detail, labels


def run_pr_body_guards() -> tuple[bool, list[dict[str, Any]], str]:
    env = os.environ.copy()
    env["PBT_FAILURE_DIR"] = "none"
    res = subprocess.run(
        ["bun", str(GUARD_SCRIPT), "--json"],
        cwd=ROOT,
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    try:
        payload = json.loads(res.stdout)
    except json.JSONDecodeError:
        tail = (res.stdout + res.stderr)[-1500:]
        return False, [], f"pr-body-guard.ts failed to emit JSON (exit {res.returncode}):\n{tail}"
    outcomes: list[dict[str, Any]] = payload.get("outcomes") or []
    ok = res.returncode == 0 and bool(payload.get("ok")) and all(o.get("ok") for o in outcomes)
    return ok, outcomes, ""


def main() -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--seed", type=int, default=42, help="deterministic Tear seed (default: 42)")
    parser.add_argument("--runs", type=int, default=None, help="override trial count per scenario")
    parser.add_argument(
        "--verbose", action="store_true", help="print per-probe trial and step counts on passing runs"
    )
    args = parser.parse_args()

    started = time.monotonic()
    ensure_dependencies()
    tear_bin = resolve_tear_bin()

    workers = min(len(RUNS) + 1, max(2, os.cpu_count() or 2))
    with ThreadPoolExecutor(max_workers=workers) as pool:
        tear_futures = [
            pool.submit(run_tear_case, run, tear_bin, args.seed, args.runs) for run in RUNS
        ]
        guard_future = pool.submit(run_pr_body_guards)
        tear_results = [f.result() for f in tear_futures]
        guard_ok, guard_outcomes, guard_err = guard_future.result()

    failed = 0
    for run, (ok, detail, labels) in zip(RUNS, tear_results):
        failed += not ok
        print(f"{'PASS' if ok else 'FAIL'} [{run.kind}] {run.name}: {detail}")
        if args.verbose and not run.breaks and labels:
            for item in sorted(labels, key=lambda x: str(x.get("tag", ""))):
                print(
                    f"    probe {item['tag']}: {item['trials']} trials ({item['percent']:.1f}%), "
                    f"{item['steps']} steps"
                )

    if guard_err:
        failed += 1
        print(f"FAIL [hook guard] pr-body-guard.ts: {guard_err}")
    else:
        for outcome in guard_outcomes:
            ok = bool(outcome.get("ok"))
            failed += not ok
            print(
                f"{'PASS' if ok else 'FAIL'} [hook guard] {outcome['name']} "
                f"({outcome['rule']}): {outcome['detail']}"
            )

    residue = [
        p
        for p in (ROOT / ".tear-failures", SKILL / ".tear-failures", SKILL / "scripts" / ".tear-failures")
        if p.exists()
    ]
    if residue:
        failed += 1
        print(f"FAIL [hygiene] unexpected .tear-failures residue: {', '.join(str(p) for p in residue)}")

    elapsed = time.monotonic() - started
    total_checks = len(RUNS) + (len(guard_outcomes) if not guard_err else 1)
    if failed:
        print(
            f"{failed}/{total_checks} check(s) failed in {elapsed:.2f}s. Read SKILL.md, 'When the check fails'."
        )
        return 1
    print(f"OK: all {total_checks} checks passed in {elapsed:.2f}s (seed={args.seed}, zero .tear-failures residue).")
    return 0


if __name__ == "__main__":
    sys.exit(main())

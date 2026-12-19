#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""Verify the plugin rollout protocol with @anomaly/tear and real gate scripts.

Exits 0 only when:
1. Every Tear protocol run in RUNS gives its expected result: each rule holds
   on today's protocol with every reach probe met, each known open finding
   still breaks its rule, and each past bug and mutant breaks the rule it
   targets.
2. The real `.github/scripts/` gate checks (`plugin_catalogs.py`,
   `plugin_isolation.py`, `manifest_versions.py`) accept a clean synthetic
   tree and reject each broken tree shape that `Gate(t)` and the no-version
   rule model.
3. No `.tear-failures/` directory is left behind.
"""

import argparse
import json
import os
import shutil
import subprocess
import sys
import time
import uuid
from dataclasses import dataclass
from pathlib import Path

SKILL = Path(__file__).resolve().parent.parent
ROOT = SKILL.parent.parent.parent
TEAR_TEST = SKILL / "scripts" / "plugin-rollout.tear.ts"
GITHUB_SCRIPTS = ROOT / ".github" / "scripts"

DEFAULT_RUNS = 400
DEFAULT_SEED = 42

ALL_RULES = [
    "DocStepsReachEveryFolder",
    "NeverLoadsUncommittedEdits",
    "FoldersListed",
    "EntriesPointAtFolders",
    "NoCrossPluginNames",
]


@dataclass(frozen=True)
class Run:
    test_id: str
    name: str
    kind: str
    rules: list[str]

    @property
    def breaks(self) -> bool:
        return self.kind != "holds"


def holds(test_id: str, name: str, without: set[str]) -> Run:
    return Run(test_id, name, "holds", [r for r in ALL_RULES if r not in without])


RUNS = [
    holds(
        "holds-today-single-pr",
        "today, one PR at a time, one Claude Code folder, two Hermes profiles",
        set(),
    ),
    holds(
        "holds-today-two-claude-dirs",
        "today, two Claude Code folders",
        {"DocStepsReachEveryFolder"},
    ),
    holds(
        "holds-today-two-prs",
        "today, two PRs open at once",
        {"FoldersListed", "NoCrossPluginNames"},
    ),
    Run(
        "finding-two-claude-dirs",
        "finding: the Claude Code update steps reach only the active config folder",
        "finding",
        ["DocStepsReachEveryFolder"],
    ),
    Run(
        "finding-two-prs-folders-listed",
        "finding: two PRs pass checks on different bases and merge into an unlisted plugin folder",
        "finding",
        ["FoldersListed"],
    ),
    Run(
        "finding-two-prs-cross-plugin",
        "finding: two PRs pass checks on different bases and merge into a cross-plugin name",
        "finding",
        ["NoCrossPluginNames"],
    ),
    Run(
        "past-bug-version-key",
        "2352b4b, fixed by f02383d: a content change keeps the version, and the update skips it",
        "past bug",
        ["DocStepsReachEveryFolder"],
    ),
    Run(
        "past-bug-external-dirs",
        "2026-11-19, fixed by 94537ee: a Hermes profile loads an agent's edits from the checkout",
        "past bug",
        ["NeverLoadsUncommittedEdits"],
    ),
    Run(
        "past-bug-no-catalog-check",
        "7bbb754, fixed by 0f729df: a new plugin is listed in the Claude Code catalog only",
        "past bug",
        ["FoldersListed"],
    ),
    Run(
        "past-bug-no-isolation-check",
        "before 3cb84a7: a plugin names another plugin's skill",
        "past bug",
        ["NoCrossPluginNames"],
    ),
    Run(
        "mutant-listed-only-check",
        "mutant: the catalog check skips entries whose folder is gone",
        "mutant",
        ["EntriesPointAtFolders"],
    ),
]


def ensure_tear_installed() -> str:
    """Ensure @anomaly/tear is installed locally and return its native binary path."""
    bun = shutil.which("bun")
    if not bun:
        raise RuntimeError(
            "bun is required on PATH to run @anomaly/tear MBT tests."
        )

    pkg_marker = SKILL / "node_modules" / "@anomaly" / "tear" / "package.json"
    if not pkg_marker.is_file():
        offline = subprocess.run(
            [bun, "install", "--offline", "--frozen-lockfile"],
            cwd=SKILL,
            capture_output=True,
            text=True,
            check=False,
        )
        if offline.returncode != 0:
            online = subprocess.run(
                [bun, "install", "--frozen-lockfile"],
                cwd=SKILL,
                capture_output=True,
                text=True,
                check=False,
            )
            if online.returncode != 0:
                raise RuntimeError(
                    "bun install --frozen-lockfile failed in "
                    f"{SKILL}:\n{online.stdout}{online.stderr}"
                )

    res = subprocess.run(
        [
            bun,
            "-e",
            "import { resolveTearBinaryPath } from '@anomaly/tear'; "
            "process.stdout.write(resolveTearBinaryPath());",
        ],
        cwd=SKILL,
        capture_output=True,
        text=True,
        check=False,
    )
    if res.returncode != 0 or not res.stdout.strip():
        raise RuntimeError(
            f"Failed to resolve tear binary path:\n{res.stdout}{res.stderr}"
        )
    return res.stdout.strip()


def format_step(entry: dict) -> str:
    step = entry.get("step") or {}
    reply = entry.get("reply") or {}
    op = step.get("op", "?")
    if op == "init":
        return f"Init(extra={'true' if step.get('extra') else 'false'})"
    if op == "prOpens":
        return f"PrOpens({step.get('pr')}: {step.get('diff')})"
    if op == "checksRun":
        result = reply.get("prResult", "?")
        return f"ChecksRun({step.get('pr')}: {result})"
    if op == "prMerges":
        return f"PrMerges({step.get('pr')})"
    if op == "claudeUpdates":
        return f"ClaudeUpdates({step.get('dir')})"
    if op == "hermesInstalls":
        return f"HermesInstalls({step.get('dir')})"
    if op == "agentEditsCheckout":
        return "AgentEditsCheckout"
    if op == "checkoutPulls":
        return "CheckoutPulls"
    return str(op)


def format_trace(failure: dict | None) -> str:
    if not failure:
        return "(no trace)"
    steps = failure.get("steps") or []
    return " -> ".join(format_step(s) for s in steps)


def run_tear_suite(
    tear_bin: str, runs: int, seed: int, report_path: Path
) -> tuple[dict[str, dict], float]:
    env = os.environ.copy()
    env["PBT_FAILURE_DIR"] = "none"
    cmd = [
        tear_bin,
        "test",
        str(TEAR_TEST),
        "--runs",
        str(runs),
        "--seed",
        str(seed),
        "--json",
    ]
    start = time.monotonic()
    proc = subprocess.run(
        cmd,
        cwd=ROOT,
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    elapsed = time.monotonic() - start
    if proc.returncode not in (0, 1):
        raise RuntimeError(
            f"tear test failed with exit {proc.returncode}:\n"
            f"{proc.stdout[-2000:]}\n{proc.stderr[-2000:]}"
        )
    report_path.write_text(proc.stdout, encoding="utf-8")
    try:
        payload = json.loads(proc.stdout)
    except json.JSONDecodeError as exc:
        raise RuntimeError(
            f"Could not parse tear --json output: {exc}\n"
            f"stdout tail: {proc.stdout[-1000:]}\n"
            f"stderr tail: {proc.stderr[-1000:]}"
        ) from exc
    by_id = {entry["test"]: entry for entry in payload.get("tests", [])}
    return by_id, elapsed


def evaluate_tear_run(
    run: Run, entry: dict | None, expected_runs: int
) -> tuple[bool, str, list[str]]:
    if entry is None:
        return False, f"missing Tear test result for {run.test_id}", []

    status = entry.get("status")
    report = entry.get("report") or {}
    if run.breaks:
        expected_op = f"assert:{run.rules[0]}"
        failure = report.get("failure")
        actual_op = (failure or {}).get("origin", {}).get("operator")
        if status != "fail" or failure is None:
            return False, f"{run.rules[0]} holds (expected break)", []
        if actual_op != expected_op:
            return (
                False,
                f"expected {expected_op}, got {actual_op}: "
                f"{(failure.get('kind') or {}).get('message', '')}",
                [],
            )
        path = format_trace(failure)
        token = failure.get("replayToken") or report.get("lastReplayToken") or ""
        return (
            True,
            f"{run.rules[0]} breaks (run {report.get('runs')}, "
            f"{len(failure.get('steps') or [])} steps), path: {path} "
            f"[replay: {token}]",
            [],
        )

    coverage = report.get("coverage") or []
    unmet = [c for c in coverage if c.get("status") != "met"]
    if status != "pass" or report.get("failedRuns", 0) != 0:
        failure = report.get("failure")
        if failure:
            op = (failure.get("origin") or {}).get("operator", "unknown")
            path = format_trace(failure)
            return False, f"{op} breaks, path: {path}", []
        if unmet:
            bad = ", ".join(
                f"{c['label']}={c['percent']:.1f}%<{c['minPercent']}%"
                for c in unmet
            )
            return False, f"unmet reach probe(s): {bad}", []
        return False, f"unexpected status={status}", []

    if report.get("passed") != expected_runs:
        return (
            False,
            f"expected {expected_runs} passing trials, got {report.get('passed')}",
            [],
        )
    if not coverage:
        return False, "no reach probes declared on holds run", []

    probe_lines = [
        f"{c['label']}={c['trials']}/{expected_runs} ({c['percent']:.0f}%)"
        for c in coverage
    ]
    detail = (
        f"{len(run.rules)} rules hold, {report.get('passed')} trials / "
        f"{report.get('totalSteps', 0):,} steps, "
        f"{len(coverage)}/{len(coverage)} reach probes met"
    )
    return True, detail, probe_lines


def write_json(path: Path, data: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")


def write_plugin(
    root: Path,
    name: str,
    *,
    with_manifests: bool = True,
    manifest_version: bool = False,
    skill_text: str | None = None,
) -> None:
    plugin_dir = root / "plugins" / name
    plugin_dir.mkdir(parents=True, exist_ok=True)
    if with_manifests:
        base_manifest: dict[str, object] = {"name": name}
        claude_manifest: dict[str, object] = {"name": name}
        if manifest_version:
            claude_manifest["version"] = "1.0.0"
        write_json(plugin_dir / "plugin.json", base_manifest)
        write_json(plugin_dir / ".claude-plugin" / "plugin.json", claude_manifest)
        write_json(plugin_dir / ".codex-plugin" / "plugin.json", base_manifest)
        write_json(
            plugin_dir / ".antigravity-plugin" / "plugin.json",
            {"name": name, "description": f"Synthetic {name} plugin."},
        )
    if skill_text is not None:
        skill = plugin_dir / "skills" / "demo" / "SKILL.md"
        skill.parent.mkdir(parents=True, exist_ok=True)
        skill.write_text(skill_text, encoding="utf-8")


def write_synthetic_repo(
    root: Path,
    *,
    plugins: list[str],
    claude_entries: list[str],
    codex_entries: list[str],
    extra_manifestless: bool = False,
    core_skill_text: str = "# Demo\n\nNo cross-plugin names.\n",
    core_manifest_version: bool = False,
    claude_catalog_version: bool = False,
) -> None:
    for name in plugins:
        write_plugin(
            root,
            name,
            with_manifests=not (extra_manifestless and name == "extra"),
            manifest_version=(core_manifest_version and name == "core"),
            skill_text=core_skill_text if name == "core" else "# Helper\n",
        )

    claude_plugins = []
    for name in claude_entries:
        entry: dict[str, object] = {"name": name, "source": f"./plugins/{name}"}
        if claude_catalog_version and name == "core":
            entry["version"] = "1.0.0"
        claude_plugins.append(entry)
    write_json(
        root / ".claude-plugin" / "marketplace.json",
        {"name": "synthetic", "plugins": claude_plugins},
    )

    codex_plugins = [
        {"name": name, "source": {"source": "local", "path": f"./plugins/{name}"}}
        for name in codex_entries
    ]
    write_json(
        root / ".agents" / "plugins" / "marketplace.json",
        {"name": "synthetic", "plugins": codex_plugins},
    )


def run_gate_script(script_name: str, repo_dir: Path) -> tuple[int, str]:
    script = GITHUB_SCRIPTS / script_name
    proc = subprocess.run(
        [sys.executable, str(script)],
        cwd=repo_dir,
        capture_output=True,
        text=True,
        check=False,
    )
    return proc.returncode, (proc.stdout + proc.stderr).strip()


def run_real_gate_crosschecks(work: Path) -> list[tuple[str, bool, str]]:
    """Exercise the real .github/scripts gate scripts on synthetic repo trees."""
    results: list[tuple[str, bool, str]] = []

    def check_case(
        label: str,
        case_slug: str,
        setup_kwargs: dict,
        checks: list[tuple[str, int, tuple[str, ...]]],
    ) -> None:
        case_dir = work / f"gate-{case_slug}"
        write_synthetic_repo(case_dir, **setup_kwargs)
        for script_name, expect_rc, expect_substrings in checks:
            rc, out = run_gate_script(script_name, case_dir)
            missing = [s for s in expect_substrings if s not in out]
            ok = rc == expect_rc and not missing
            first_line = out.splitlines()[0] if out else "(no output)"
            if ok:
                results.append(
                    (label, True, f"{script_name} exited {rc}: {first_line}")
                )
            else:
                results.append(
                    (
                        label,
                        False,
                        f"{script_name} exited {rc} (expected {expect_rc}"
                        + (f", missing {missing!r}" if missing else "")
                        + f"): {out}",
                    )
                )

    # 1. Clean tree: all three real gate scripts pass.
    check_case(
        "clean synthetic tree passes all three gate scripts",
        "clean",
        dict(
            plugins=["base", "core", "extra"],
            claude_entries=["base", "core", "extra"],
            codex_entries=["base", "core", "extra"],
        ),
        [
            ("plugin_catalogs.py", 0, ("agree",)),
            ("plugin_isolation.py", 0, ()),
            ("manifest_versions.py", 0, ()),
        ],
    )

    # 2. Unlisted folder in Codex catalog (addExtraClaudeOnly -> FoldersListed).
    check_case(
        "plugin_catalogs.py rejects folder missing from Codex catalog (FoldersListed)",
        "unlisted-codex",
        dict(
            plugins=["base", "core", "extra"],
            claude_entries=["base", "core", "extra"],
            codex_entries=["base", "core"],
        ),
        [
            (
                "plugin_catalogs.py",
                1,
                (".agents/plugins/marketplace.json: add an entry for plugins/extra",),
            )
        ],
    )

    # 3. Unlisted folder after two-PR race (removeExtra + fileInExtra -> FoldersListed).
    check_case(
        "plugin_catalogs.py rejects manifestless leftover folder in both catalogs (FoldersListed)",
        "unlisted-both",
        dict(
            plugins=["base", "core", "extra"],
            claude_entries=["base", "core"],
            codex_entries=["base", "core"],
            extra_manifestless=True,
        ),
        [
            (
                "plugin_catalogs.py",
                1,
                (
                    ".claude-plugin/marketplace.json: add an entry for plugins/extra",
                    ".agents/plugins/marketplace.json: add an entry for plugins/extra",
                ),
            )
        ],
    )

    # 4. Dangling catalog entry (removeExtraKeepEntry -> EntriesPointAtFolders).
    check_case(
        "plugin_catalogs.py rejects dangling catalog entry (EntriesPointAtFolders)",
        "dangling-entry",
        dict(
            plugins=["base", "core"],
            claude_entries=["base", "core"],
            codex_entries=["base", "core", "extra"],
        ),
        [
            (
                "plugin_catalogs.py",
                1,
                (
                    "has no .codex-plugin/plugin.json",
                    "remove the entry for plugins/extra",
                ),
            )
        ],
    )

    # 5. Cross-plugin reference before target plugin exists (matches two-PR finding).
    check_case(
        "plugin_isolation.py allows extra:helper before plugins/extra exists (two-PR finding)",
        "cross-ref-before-extra",
        dict(
            plugins=["base", "core"],
            claude_entries=["base", "core"],
            codex_entries=["base", "core"],
            core_skill_text="Run `extra:helper`.\n",
        ),
        [("plugin_isolation.py", 0, ())],
    )

    # 6. Cross-plugin reference when target plugin exists (NoCrossPluginNames).
    check_case(
        "plugin_isolation.py rejects cross-plugin skill name (NoCrossPluginNames)",
        "cross-ref-with-extra",
        dict(
            plugins=["base", "core", "extra"],
            claude_entries=["base", "core", "extra"],
            codex_entries=["base", "core", "extra"],
            core_skill_text="Run `extra:helper`.\n",
        ),
        [("plugin_isolation.py", 1, ("extra:helper",))],
    )

    # 7. Manifest sets "version" (versionKey -> DocStepsReachEveryFolder).
    check_case(
        'manifest_versions.py rejects manifest "version" key (versionKey)',
        "manifest-version",
        dict(
            plugins=["base", "core"],
            claude_entries=["base", "core"],
            codex_entries=["base", "core"],
            core_manifest_version=True,
        ),
        [("manifest_versions.py", 1, ('sets "version"',))],
    )

    # 8. Catalog entry sets "version" (versionKey -> DocStepsReachEveryFolder).
    check_case(
        'manifest_versions.py rejects catalog entry "version" key (versionKey)',
        "catalog-version",
        dict(
            plugins=["base", "core"],
            claude_entries=["base", "core"],
            codex_entries=["base", "core"],
            claude_catalog_version=True,
        ),
        [("manifest_versions.py", 1, ('sets "version"',))],
    )

    return results


def find_tear_failures_residue() -> list[Path]:
    found: list[Path] = []
    for base in (ROOT, SKILL, SKILL / "scripts"):
        candidate = base / ".tear-failures"
        if candidate.exists():
            found.append(candidate)
    return found


def main() -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument(
        "--runs",
        type=int,
        default=DEFAULT_RUNS,
        help=f"trials per Tear test (default: {DEFAULT_RUNS})",
    )
    parser.add_argument(
        "--seed",
        type=int,
        default=DEFAULT_SEED,
        help=f"deterministic 64-bit seed (default: {DEFAULT_SEED})",
    )
    parser.add_argument(
        "--keep",
        action="store_true",
        help="keep the Tear JSON report and synthetic gate trees under .agents/scratch/",
    )
    parser.add_argument(
        "--probes",
        action="store_true",
        help="print full per-label reach probe counts for every holds run",
    )
    args = parser.parse_args()

    tear_bin = ensure_tear_installed()
    work = (
        ROOT
        / ".agents"
        / "scratch"
        / f"verify-plugin-rollout-{uuid.uuid4().hex[:8]}"
    )
    work.mkdir(parents=True)
    failed = 0
    try:
        by_id, tear_elapsed = run_tear_suite(
            tear_bin, args.runs, args.seed, work / "tear-report.json"
        )
        for run in RUNS:
            ok, detail, probe_lines = evaluate_tear_run(
                run, by_id.get(run.test_id), args.runs
            )
            failed += not ok
            print(f"{'PASS' if ok else 'FAIL'} [{run.kind}] {run.name}: {detail}")
            if args.probes and probe_lines:
                print(f"  probes: {', '.join(probe_lines)}")

        gate_start = time.monotonic()
        gate_results = run_real_gate_crosschecks(work)
        gate_elapsed = time.monotonic() - gate_start
        for label, ok, detail in gate_results:
            failed += not ok
            print(f"{'PASS' if ok else 'FAIL'} [gate] {label}: {detail}")

        residue = find_tear_failures_residue()
        if residue:
            failed += 1
            paths = ", ".join(str(p.relative_to(ROOT)) for p in residue)
            print(f"FAIL [clean] unexpected .tear-failures residue: {paths}")
        else:
            print("PASS [clean] zero .tear-failures residue")

        print(
            f"Summary: {len(RUNS)} Tear runs ({tear_elapsed:.2f}s, "
            f"runs={args.runs}, seed={args.seed}), "
            f"{len(gate_results)} real-code gate checks ({gate_elapsed:.2f}s)."
        )
    finally:
        if args.keep:
            print(f"kept {work}")
        else:
            shutil.rmtree(work, ignore_errors=True)

    if failed:
        print(
            f"{failed} check(s) did not give the expected result. "
            "Read SKILL.md, 'When the check fails'."
        )
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())

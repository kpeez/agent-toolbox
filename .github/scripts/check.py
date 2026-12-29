#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""Run every repository check in parallel, and print the output of each check that fails.

This repository runs no GitHub Actions. `.githooks/check` runs this script on a
clean checkout, with the versions of bun, node, and claude that it names. It
needs uv, bun, node, npm, fish, zstd, mise, and claude.

Usage: check.py [name ...]   run only the named checks (default: all)
"""

import argparse
import filecmp
import os
import re
import shutil
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SCRIPTS = ".github/scripts"
TYPECHECK = ".github/typecheck"
NEEDS = ("uv", "bun", "node", "npm", "fish", "zstd", "mise", "claude")
# Node 22.18 is the oldest Node that strips types. Node 24.1 is the newest without import.meta.main.
OLD_NODES = ("22.18.0", "24.1.0")
TIMEOUT_S = 600
WORKERS = 4

Result = tuple[bool, str]


def run(*commands: list[str]) -> Result:
    """Run each command, even after one fails, and join their output."""
    ok, output = True, []
    for command in commands:
        try:
            done = subprocess.run(
                command,
                cwd=ROOT,
                check=False,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                timeout=TIMEOUT_S,
            )
        except subprocess.TimeoutExpired:
            ok = False
            output.append(f"$ {' '.join(command)}\ntimed out after {TIMEOUT_S} s")
            continue
        if done.returncode != 0:
            ok = False
            output.append(f"$ {' '.join(command)}\n{done.stdout}exit {done.returncode}")
    return ok, "\n".join(output)


def typecheck() -> Result:
    ok, output = run(["npm", "ci", "--silent", "--prefer-offline", "--prefix", TYPECHECK])
    if not ok:
        return ok, output
    return run(["npx", "--prefix", TYPECHECK, "tsc", "-p", f"{TYPECHECK}/tsconfig.json"])


def antigravity_rules() -> Result:
    """Antigravity CLI skips hooks/hooks.json and loads rules/AGENTS.md. The eval harness rejects symlinks, so it is a copy."""
    different = [
        f"plugins/{plugin}/rules/AGENTS.md differs from plugins/{plugin}/hooks/session-start.md"
        for plugin in ("swe", "lab")
        if not filecmp.cmp(
            ROOT / f"plugins/{plugin}/hooks/session-start.md",
            ROOT / f"plugins/{plugin}/rules/AGENTS.md",
            shallow=False,
        )
    ]
    return not different, "\n".join(different)


def model_roles() -> Result:
    """Skills name model roles. Only plugins/*/agents/ and swe external-agents may pin a model name."""
    names = re.compile(r"\b(opus|sonnet|haiku)\b", re.IGNORECASE)
    tracked = subprocess.run(
        ["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard", "plugins"],
        cwd=ROOT,
        check=True,
        capture_output=True,
        text=True,
    ).stdout.split("\0")
    hits = []
    for name in filter(None, tracked):
        path = ROOT / name
        if (
            name.split("/")[2] == "agents"
            or name.startswith("plugins/swe/skills/external-agents/")
            or not path.is_file()
        ):
            continue
        for number, line in enumerate(path.read_text(errors="replace").splitlines(), 1):
            if names.search(line):
                hits.append(f"{name}:{number}: {line.strip()}")
    return not hits, "\n".join(hits)


def hook_matrix() -> Result:
    """Pass real binaries to the matrix, because a mise shim cannot run in its sandboxed HOME."""
    launchers = [["bun"], *(["mise", "exec", f"node@{v}", "--", "node"] for v in OLD_NODES)]
    runtimes = []
    for launcher in launchers:
        found = subprocess.run(
            [*launcher, "-p", "process.execPath"],
            cwd=ROOT,
            check=False,
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
            timeout=TIMEOUT_S,
        )
        if found.returncode != 0:
            return False, f"cannot run {' '.join(launcher)}:\n{found.stderr}"
        runtimes.append(found.stdout.strip())
    flags = [arg for runtime in runtimes for arg in ("--runtime", runtime)]
    return run(["uv", "run", f"{SCRIPTS}/hook_matrix.py", *flags])


def script(name: str):
    return lambda: run(["uv", "run", f"{SCRIPTS}/{name}.py"])


def verify(name: str):
    return lambda: run(["uv", "run", f".agents/skills/verify-{name}/scripts/check.py"])


def unittest(suite: str):
    return lambda: run(["uv", "run", "-m", "unittest", "discover", "-s", suite])


def node_test(suite: str):
    return lambda: run(["node", "--test", suite])


def claude_mods() -> Result:
    mods = sorted(p.relative_to(ROOT) for p in (ROOT / "claude-mods").iterdir() if p.is_dir())
    return run(*(["claude", "plugin", "test", str(mod)] for mod in mods))


CHECKS = {
    # The longest check starts first.
    "eval-tests": unittest("evals/skills/tests"),
    "typecheck": typecheck,
    "plugin-catalogs": script("plugin_catalogs"),
    "plugin-isolation": script("plugin_isolation"),
    "private-paths": script("private_paths"),
    "manifest-versions": script("manifest_versions"),
    "hook-runtime": script("hook_runtime"),
    "import-meta-main": script("import_meta_main"),
    "stale-references": script("stale_references"),
    "antigravity-rules": antigravity_rules,
    "model-roles": model_roles,
    "eval-facets": lambda: run(["uv", "run", "evals/skills/facets.py", "check"]),
    "eval-cases": lambda: run(["uv", "run", "evals/skills/skill_eval.py", "validate"]),
    "autoresearch-tests": unittest("plugins/lab/skills/autoresearch/scripts/tests"),
    "ship-pr-tests": node_test("plugins/swe/skills/ship-pr/scripts/tests/"),
    "recall-tests": node_test("plugins/swe/skills/recall/scripts/tests/"),
    "rex-agents-tests": node_test("plugins/rex-agents/scripts/tests/"),
    "claude-mods-tests": claude_mods,
    "hook-matrix": hook_matrix,
    "verify-tech-tree": verify("tech-tree"),
    "verify-rex-mirror": verify("rex-mirror"),
    "verify-eval-budget": verify("eval-budget"),
    "verify-autoresearch-cleanup": verify("autoresearch-cleanup"),
    "verify-plugin-rollout": verify("plugin-rollout"),
    "verify-pr-lifecycle": verify("pr-lifecycle"),
}


def main() -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("name", nargs="*", help=", ".join(CHECKS))
    selected = parser.parse_args().name or list(CHECKS)
    if unknown := set(selected) - set(CHECKS):
        parser.error(f"no such check: {', '.join(sorted(unknown))}")
    missing = [tool for tool in NEEDS if shutil.which(tool) is None]
    if missing:
        print(f"check.py: install these tools or add them to PATH: {', '.join(missing)}")
        return 1

    def timed(name: str) -> tuple[bool, str, float]:
        start = time.monotonic()
        try:
            ok, output = CHECKS[name]()
        except Exception as error:  # noqa: BLE001 - one broken check must not hide the others
            ok, output = False, f"{type(error).__name__}: {error}"
        return ok, output, time.monotonic() - start

    # Some checks start their own worker pools. Keep them on the same few CPUs, because other
    # jobs share the machine. macOS has no CPU affinity.
    if hasattr(os, "sched_setaffinity"):
        os.sched_setaffinity(0, sorted(os.sched_getaffinity(0))[:WORKERS])

    start = time.monotonic()
    failed = []
    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        futures = {pool.submit(timed, name): name for name in selected}
        for future in as_completed(futures):
            ok, output, seconds = future.result()
            print(f"{'pass' if ok else 'FAIL'}  {futures[future]}  {seconds:.1f}s", flush=True)
            if not ok:
                failed.append(futures[future])
                print(output, flush=True)
    total = time.monotonic() - start
    if failed:
        print(f"\n{len(failed)} of {len(selected)} checks failed in {total:.0f}s: {', '.join(sorted(failed))}")
        return 1
    print(f"\nAll {len(selected)} checks passed in {total:.0f}s.")
    return 0


if __name__ == "__main__":
    sys.exit(main())

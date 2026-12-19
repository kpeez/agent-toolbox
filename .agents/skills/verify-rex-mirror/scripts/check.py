#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""Verify the rex-agents mirror block lifecycle with @anomaly/tear MBT and real-code checks.

Installs pinned @anomaly/tear dependencies inside this skill folder via
`bun install --frozen-lockfile` when `node_modules/` is absent, then runs
`scripts/check.ts`. Exits 0 only when every model run, reach probe, real-code
helper check, and source guard gives its expected result.
"""

import shutil
import subprocess
import sys
from pathlib import Path

SKILL = Path(__file__).resolve().parent.parent
CHECK_TS = Path(__file__).resolve().parent / "check.ts"
TEAR_PKG = SKILL / "node_modules" / "@anomaly" / "tear" / "package.json"


def ensure_deps(bun: str) -> None:
    if TEAR_PKG.is_file():
        return
    offline = subprocess.run(
        [bun, "install", "--offline", "--frozen-lockfile"],
        cwd=SKILL,
        capture_output=True,
        text=True,
        check=False,
    )
    if offline.returncode == 0 and TEAR_PKG.is_file():
        return
    online = subprocess.run(
        [bun, "install", "--frozen-lockfile"],
        cwd=SKILL,
        check=False,
    )
    if online.returncode != 0 or not TEAR_PKG.is_file():
        sys.stderr.write(
            f"verify-rex-mirror: failed to install @anomaly/tear in {SKILL}\n"
        )
        sys.exit(online.returncode or 1)


def main() -> int:
    bun = shutil.which("bun")
    if not bun:
        sys.stderr.write(
            "verify-rex-mirror: `bun` is required on PATH to run @anomaly/tear MBT checks.\n"
        )
        return 1
    ensure_deps(bun)
    result = subprocess.run(
        [bun, str(CHECK_TS), *sys.argv[1:]],
        check=False,
    )
    return result.returncode


if __name__ == "__main__":
    sys.exit(main())

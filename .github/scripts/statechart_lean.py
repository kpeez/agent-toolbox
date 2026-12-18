#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""Install the statechart skill's pinned Lean 4 toolchain with mise, and print
a LEAN_SYSROOT=<dir> line for $GITHUB_ENV.

The version and asset sha256 pins are read from lean/ir.ts and
lean/toolchain.ts, so CI tests the same Lean 4 release that the skill installs
on first use.
"""

import platform
import re
import subprocess
import sys
from pathlib import Path

IR_TS = Path("plugins/swe/skills/statechart/scripts/lean/ir.ts")
TOOLCHAIN_TS = Path("plugins/swe/skills/statechart/scripts/lean/toolchain.ts")


def platform_key() -> str:
    machine = platform.machine().lower()
    if sys.platform == "darwin" and machine == "arm64":
        return "darwin_aarch64"
    if sys.platform == "darwin" and machine == "x86_64":
        return "darwin_x86_64"
    if sys.platform == "linux" and machine in ("x86_64", "amd64"):
        return "linux_x86_64"
    if sys.platform == "linux" and machine in ("aarch64", "arm64"):
        return "linux_aarch64"
    sys.exit(f"Unsupported platform for Lean 4: {sys.platform} {machine}")


def pinned_tool() -> tuple[str, str]:
    ir_text = IR_TS.read_text()
    ver_match = re.search(
        r'^export const SUPPORTED_LEAN =\s*"([^"]+)"', ir_text, re.MULTILINE
    )
    if not ver_match:
        sys.exit(f"{IR_TS}: no SUPPORTED_LEAN export found. Update {__file__}.")
    version = ver_match[1]
    bare = version.removeprefix("v")
    key = platform_key()
    tc_text = TOOLCHAIN_TS.read_text()
    asset_match = re.search(
        rf'{key}:\s*\{{\s*filename:\s*"([^"]+)",\s*sha256:\s*"([0-9a-f]+)"',
        tc_text,
    )
    if not asset_match:
        sys.exit(f"{TOOLCHAIN_TS}: no {key} asset found. Update {__file__}.")
    filename, sha256 = asset_match[1], asset_match[2]
    url = f"https://github.com/leanprover/lean4/releases/download/{version}/{filename}"
    return bare, f"http:lean[url={url},checksum=sha256:{sha256}]@{bare}"


def mise(*args: str) -> str:
    return subprocess.run(
        ["mise", *args], check=True, capture_output=True, text=True
    ).stdout.strip()


def find_sysroot(root: Path) -> Path:
    candidates = [root, *sorted(p for p in root.iterdir() if p.is_dir())]
    for candidate in candidates:
        lean = candidate / "bin" / "lean"
        lake = candidate / "bin" / "lake"
        if lean.is_file() and lake.is_file():
            return candidate
    sys.exit(f"mise reported {root}, but no bin/lean and bin/lake exist inside it.")


bare, tool = pinned_tool()
subprocess.run(["mise", "install", tool], check=True, stdout=sys.stderr)
sysroot = find_sysroot(Path(mise("where", tool)))
probe = subprocess.run(
    [str(sysroot / "bin" / "lean"), "--version"],
    check=True,
    capture_output=True,
    text=True,
)
if bare not in probe.stdout:
    sys.exit(f"{sysroot / 'bin' / 'lean'} reported {probe.stdout.strip()}, expected {bare}.")
print(f"LEAN_SYSROOT={sysroot}")

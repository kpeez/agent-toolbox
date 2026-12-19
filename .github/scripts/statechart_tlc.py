#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""Install the pinned TLC and Java tools with mise, and print
TLA2TOOLS=<jar> and JAVA=<java> lines for $GITHUB_ENV.
"""

import subprocess
import sys
from pathlib import Path

TLC_TOOL = (
    "http:tla2tools["
    "url=https://github.com/tlaplus/tlaplus/releases/download/v1.7.4/tla2tools.jar,"
    "checksum=sha256:936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88"
    "]@1.7.4"
)
JAVA_TOOL = "java@temurin-25"


def mise(*args: str) -> str:
    return subprocess.run(
        ["mise", *args], check=True, capture_output=True, text=True
    ).stdout.strip()


subprocess.run(["mise", "install", JAVA_TOOL, TLC_TOOL], check=True, stdout=sys.stderr)
jar = Path(mise("where", TLC_TOOL)) / "tla2tools.jar"
java_bin = Path(mise("which", "java", "--tool", JAVA_TOOL))
for path in (jar, java_bin):
    if not path.is_file():
        sys.exit(f"mise reported {path}, but it is not a file.")
print(f"TLA2TOOLS={jar}")
print(f"JAVA={java_bin}")

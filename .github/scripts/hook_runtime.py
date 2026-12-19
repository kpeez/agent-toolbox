#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""Fail when a plugin hook runs a runtime its event class does not allow.

A hook that fires on every tool call pays its startup cost each time, so it
runs TypeScript through scripts/run-ts (bun, else node 22.18+), runs a shell
gate that sources run-ts, or cats a text file. A hook on any other event may
also run a uv Python script. A bare `bun` command is not allowed because it
has no node fallback.

Claude Code and Codex (`plugins/*/hooks/hooks.json`):
- Any allowed command may follow the guard `[ -n "$NAME" ] || exit 0; `, which
  skips the hook with no process start when the variable is unset.
- The unguarded command uses the fish-safe POSIX wrapper:
  `sh -c 'R="${PLUGIN_ROOT:-${AGENT_PLUGIN_ROOT:-$CLAUDE_PLUGIN_ROOT}}"; [ -n "$R" ] || exit 1; exec <INNER>'`
  where `<INNER>` is one plain command with `"$R"/`:
  - `sh "$R"/scripts/run-ts "$R"/<path>.ts [args]`
  - `sh "$R"/<path>.sh` (a gate that sources `scripts/run-ts`)
  - `cat "$R"/<path>.md`
  - off per-call events only: `uv run --script "$R"/<path>.py [args]`

Antigravity (`plugins/*/hooks.json`, at plugin root with CWD = plugin root):
- Top-level keys are hook names mapping to event configs (`SessionStart`,
  `PreToolUse`, `PostToolUse`, `PreInvocation`, `PostInvocation`, `Stop`).
- Non-tool events use flat handler arrays; `PreToolUse` and `PostToolUse` use
  grouped `{matcher, hooks}` entries.
- Commands use `./` plugin-relative paths (no `..`, no `$CLAUDE_PLUGIN_ROOT`)
  with an optional zero-fork guard `[ -n "$NAME" ] || { printf '...'; exit 0; }; `.
- A plugin must not define both `rules/AGENTS.md` and a root `hooks.json`
  `SessionStart` hook, which would double-inject startup instructions.

A plugin whose hooks use run-ts must ship scripts/run-ts, and every copy must
be byte-identical.
"""

import json
import re
import shlex
import sys
from pathlib import Path


PLAIN = re.compile(r'[A-Za-z0-9_./" -]*')

PER_CALL_EVENTS = {"PreToolUse", "PostToolUse", "PostToolUseFailure", "PermissionRequest"}
AGY_FLAT_EVENTS = {"SessionStart", "PreInvocation", "PostInvocation", "Stop"}
AGY_GROUPED_EVENTS = {"PreToolUse", "PostToolUse"}
AGY_EVENTS = AGY_FLAT_EVENTS | AGY_GROUPED_EVENTS

RUN_TS = "scripts/run-ts"
GUARD = re.compile(r'\[ -n "\$[A-Z_][A-Z0-9_]*" \] \|\| exit 0; ')
AGY_GUARD = re.compile(
    r'\[ -n "\$[A-Z_][A-Z0-9_]*" \] \|\| \{ printf \'(?:\{\}|\{"decision":"(?:allow|stop)"\})\\n\'; exit 0; \}; '
)
WRAPPER_PREFIX = (
    'sh -c \'R="${PLUGIN_ROOT:-${AGENT_PLUGIN_ROOT:-$CLAUDE_PLUGIN_ROOT}}"; '
    '[ -n "$R" ] || exit 1; exec '
)
WRAPPER_SUFFIX = "'"
QUOTED_ROOT = '"$R"'
ROOT = re.compile(r"\$R/")
REL_ROOT = re.compile(r"\./")


def _under_root(token: str, suffix: str, root_re: re.Pattern[str] = ROOT) -> bool:
    """True for a path under the plugin root that ends in suffix and has no `..` segment."""
    match = root_re.match(token)
    return (
        match is not None
        and token.endswith(suffix)
        and len(token) > match.end() + len(suffix)
        and ".." not in token.split("/")
    )


def _unguarded(command: str, guard_re: re.Pattern[str] = GUARD) -> str:
    match = guard_re.match(command)
    return command[match.end():] if match else command


def _unwrap_claude(command: str) -> str | None:
    if command.startswith(WRAPPER_PREFIX) and command.endswith(WRAPPER_SUFFIX):
        return command[len(WRAPPER_PREFIX):-len(WRAPPER_SUFFIX)]
    return None


def _check_inner(
    inner: str,
    event: str,
    *,
    root_re: re.Pattern[str],
    quoted_root: str | None,
    allow_cat: bool = True,
) -> tuple[str | None, bool, str | None]:
    """Check one inner command; return (error, uses_run_ts, gate_rel_path)."""
    bare = inner.replace(quoted_root, "") if quoted_root else inner
    if not PLAIN.fullmatch(bare):
        hint = (
            f'letters, digits, _ . / - " and {quoted_root} only'
            if quoted_root
            else 'letters, digits, _ . / - " only (plugin-relative ./ paths, no env vars)'
        )
        return f"must be one plain command: {hint}", False, None
    try:
        tokens = shlex.split(inner)
    except ValueError as error:
        return f"cannot parse: {error}", False, None
    if not tokens:
        return "empty command", False, None
    head, *args = tokens
    if allow_cat and head == "cat" and len(args) == 1 and _under_root(args[0], ".md", root_re):
        return None, False, None
    if len(tokens) == 2 and head == "sh" and _under_root(args[0], ".sh", root_re):
        gate_rel = args[0][root_re.match(args[0]).end():]
        return None, False, gate_rel
    if (
        head == "sh"
        and len(args) >= 2
        and (m := root_re.match(args[0])) is not None
        and args[0][m.end():] == RUN_TS
        and _under_root(args[1], ".ts", root_re)
        and not _has_flag(args)
    ):
        return None, True, None
    if (
        event not in PER_CALL_EVENTS
        and head == "uv"
        and args[:2] == ["run", "--script"]
        and len(args) >= 3
        and _under_root(args[2], ".py", root_re)
        and not _has_flag(args[3:])
    ):
        return None, False, None
    prefix = '"$R"/' if quoted_root else "./"
    if event in PER_CALL_EVENTS:
        extra = f", or `cat {prefix}<path>.md`" if allow_cat else ""
        return (
            f"{event} fires on every tool call: run `sh {prefix}scripts/run-ts {prefix}<path>.ts`, "
            f"a gate `sh {prefix}<path>.sh`{extra}, with no `..` segment",
            False,
            None,
        )
    extra = f", or `cat {prefix}<path>.md`" if allow_cat else ""
    return (
        f"must run `sh {prefix}scripts/run-ts {prefix}<path>.ts`, a gate `sh {prefix}<path>.sh`, "
        f"`uv run --script {prefix}<path>.py`{extra}, with no `..` segment",
        False,
        None,
    )


def check_command(command: str, event: str) -> tuple[str | None, bool, str | None]:
    """Check a Claude/Codex hooks/hooks.json command."""
    unguarded = _unguarded(command, GUARD)
    inner = _unwrap_claude(unguarded)
    if inner is None:
        return (
            "must use the fish-safe POSIX wrapper "
            f"`{WRAPPER_PREFIX}<command>{WRAPPER_SUFFIX}` after an optional "
            '`[ -n "$NAME" ] || exit 0; ` guard',
            False,
            None,
        )
    return _check_inner(inner, event, root_re=ROOT, quoted_root=QUOTED_ROOT, allow_cat=True)


def check_antigravity_command(command: str, event: str) -> tuple[str | None, bool, str | None]:
    """Check an Antigravity root hooks.json command."""
    unguarded = _unguarded(command, AGY_GUARD)
    return _check_inner(unguarded, event, root_re=REL_ROOT, quoted_root=None, allow_cat=False)


def _has_flag(args: list[str]) -> bool:
    return any(a.startswith("-") for a in args)


def _verify_gate_and_launcher(
    root: Path,
    plugin_dir: Path,
    uses_run_ts: bool,
    gate: str | None,
    launchers: dict[Path, bytes],
) -> str | None:
    launcher = plugin_dir / RUN_TS
    if gate is not None:
        gate_path = plugin_dir / gate
        if not gate_path.is_file():
            return f"runs {gate_path.relative_to(root)}, which is missing"
        if RUN_TS not in gate_path.read_text(encoding="utf-8"):
            return f"runs the gate {gate_path.relative_to(root)}, which must source scripts/run-ts to start TypeScript"
    if uses_run_ts or gate is not None:
        if not launcher.is_file():
            return f"needs {launcher.relative_to(root)}, which is missing"
        launchers[launcher] = launcher.read_bytes()
    return None


def main() -> int:
    root = (
        Path(sys.argv[1])
        if len(sys.argv) > 1
        else Path(__file__).resolve().parents[2]
    )
    failures = 0
    commands = 0
    launchers: dict[Path, bytes] = {}

    claude_files = sorted((root / "plugins").glob("*/hooks/hooks.json"))
    for path in claude_files:
        data = json.loads(path.read_text(encoding="utf-8"))
        plugin_dir = path.parents[1]
        for event, groups in data.get("hooks", {}).items():
            for group in groups:
                for hook in group.get("hooks", []):
                    command = hook.get("command", "")
                    commands += 1
                    reason, uses_run_ts, gate = check_command(command, event)
                    if reason is None:
                        reason = _verify_gate_and_launcher(root, plugin_dir, uses_run_ts, gate, launchers)
                    if reason is not None:
                        print(f"{path.relative_to(root)} {event}: `{command}` {reason}")
                        failures += 1

    agy_files = sorted((root / "plugins").glob("*/hooks.json"))
    for path in agy_files:
        data = json.loads(path.read_text(encoding="utf-8"))
        plugin_dir = path.parent
        has_agents_rule = (plugin_dir / "rules" / "AGENTS.md").is_file()
        if not isinstance(data, dict) or not data:
            print(f"{path.relative_to(root)}: must be a non-empty JSON object of named hooks")
            failures += 1
            continue
        for hook_name, spec in data.items():
            if not isinstance(spec, dict):
                print(f"{path.relative_to(root)} {hook_name}: hook spec must be a JSON object")
                failures += 1
                continue
            for event, entries in spec.items():
                if event == "enabled":
                    continue
                if event not in AGY_EVENTS:
                    print(f"{path.relative_to(root)} {hook_name}.{event}: unsupported Antigravity event")
                    failures += 1
                    continue
                if event == "SessionStart" and has_agents_rule:
                    print(
                        f"{path.relative_to(root)} {hook_name}.SessionStart: plugin also ships rules/AGENTS.md; "
                        "drop SessionStart from root hooks.json to avoid double-injection"
                    )
                    failures += 1
                if not isinstance(entries, list):
                    print(f"{path.relative_to(root)} {hook_name}.{event}: must be a list")
                    failures += 1
                    continue
                if event in AGY_GROUPED_EVENTS:
                    handlers = []
                    for group in entries:
                        if not isinstance(group, dict) or not isinstance(group.get("hooks"), list):
                            print(f"{path.relative_to(root)} {hook_name}.{event}: grouped event entries need matcher and hooks[]")
                            failures += 1
                            continue
                        handlers.extend(group["hooks"])
                else:
                    handlers = entries
                for hook in handlers:
                    if not isinstance(hook, dict):
                        print(f"{path.relative_to(root)} {hook_name}.{event}: handler must be an object")
                        failures += 1
                        continue
                    command = hook.get("command", "")
                    commands += 1
                    reason, uses_run_ts, gate = check_antigravity_command(command, event)
                    if reason is None:
                        reason = _verify_gate_and_launcher(root, plugin_dir, uses_run_ts, gate, launchers)
                    if reason is not None:
                        print(f"{path.relative_to(root)} {hook_name}.{event}: `{command}` {reason}")
                        failures += 1

    if len(set(launchers.values())) > 1:
        names = ", ".join(str(p.relative_to(root)) for p in sorted(launchers))
        print(f"the run-ts copies differ and must be byte-identical: {names}")
        failures += 1
    if failures:
        print(f"{failures} hook problem(s) found. See AGENTS.md.")
        return 1
    print(
        f"ok: {commands} hook commands across {len(claude_files)} Claude/Codex and {len(agy_files)} Antigravity manifests passed"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())

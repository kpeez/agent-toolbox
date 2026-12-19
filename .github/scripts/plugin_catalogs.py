#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""Fail when a marketplace catalog and the plugin folders disagree.

- The Claude catalog lists every folder in plugins/ and claude-mods/.
- The Codex catalog lists every folder in plugins/, and nothing else.
- Each entry points at a folder whose manifest for that host has the
  entry's name.
- Every folder in plugins/ ships `.antigravity-plugin/plugin.json` with valid
  metadata (`name`, `description`, `suggestedPrompts`, optional `logo`).
- All manifests of one plugin have the same name.
"""

import json
import re
import sys
from pathlib import Path

CATALOGS = {
    ".claude-plugin/marketplace.json": (
        ".claude-plugin/plugin.json",
        ["plugins", "claude-mods"],
    ),
    ".agents/plugins/marketplace.json": (".codex-plugin/plugin.json", ["plugins"]),
}
MANIFESTS = [".claude-plugin", ".codex-plugin", ".antigravity-plugin", "."]
LOGO_SUFFIXES = {".png", ".svg", ".jpg", ".jpeg", ".webp"}


def plugin_folders(*roots: str) -> list[Path]:
    return sorted(p for root in roots for p in Path().glob(f"{root}/*") if p.is_dir())


errors = []
for catalog, (manifest, roots) in CATALOGS.items():
    listed = {}
    for entry in json.loads(Path(catalog).read_text())["plugins"]:
        source = (
            entry["source"]
            if isinstance(entry["source"], str)
            else entry["source"]["path"]
        )
        folder = Path(source).as_posix()
        listed[folder] = entry["name"]
        path = Path(folder, manifest)
        if not path.is_file():
            errors.append(
                f"{catalog}: {entry['name']} points at {folder}, which has no {manifest}"
            )
        elif (name := json.loads(path.read_text()).get("name")) != entry["name"]:
            errors.append(f"{catalog}: entry {entry['name']} names {path} '{name}'")
    folders = {p.as_posix() for p in plugin_folders(*roots)}
    for folder in sorted(folders - listed.keys()):
        errors.append(f"{catalog}: add an entry for {folder}")
    for folder in sorted(listed.keys() - folders):
        errors.append(
            f"{catalog}: remove the entry for {folder}, which is not under {' or '.join(roots)}/"
        )

for plugin in plugin_folders("plugins", "claude-mods"):
    names = {
        f"{d}/plugin.json": json.loads(m.read_text()).get("name")
        for d in MANIFESTS
        if (m := plugin / d / "plugin.json").is_file()
    }
    if len(set(names.values())) > 1:
        errors.append(f"{plugin}: manifests disagree on name: {names}")

for plugin in plugin_folders("plugins"):
    agy_manifest = plugin / ".antigravity-plugin" / "plugin.json"
    if not agy_manifest.is_file():
        errors.append(f"{plugin}: missing .antigravity-plugin/plugin.json")
        continue
    data = json.loads(agy_manifest.read_text())
    if not isinstance(data.get("description"), str) or not data["description"].strip():
        errors.append(f"{agy_manifest}: description must be a non-empty string")
    prompts = data.get("suggestedPrompts")
    if prompts is not None:
        if not isinstance(prompts, list) or not (1 <= len(prompts) <= 3):
            errors.append(f"{agy_manifest}: suggestedPrompts must be a list of 1 to 3 strings")
        else:
            slash_prefix = re.compile(rf"^/{re.escape(plugin.name)}:")
            for prompt in prompts:
                if not isinstance(prompt, str) or not prompt.strip():
                    errors.append(f"{agy_manifest}: suggestedPrompts entries must be non-empty strings")
                elif slash_prefix.search(prompt):
                    errors.append(
                        f"{agy_manifest}: suggestedPrompts entry {prompt!r} uses Claude slash syntax; use plain natural language"
                    )
    logo = data.get("logo")
    if logo is not None:
        if (
            not isinstance(logo, str)
            or logo.startswith("/")
            or "://" in logo
            or ".." in Path(logo).parts
            or Path(logo).suffix.lower() not in LOGO_SUFFIXES
            or not (plugin / logo).is_file()
        ):
            errors.append(f"{agy_manifest}: logo {logo!r} must be an existing relative image inside {plugin}")

print("\n".join(errors) or "Catalogs and plugin manifests agree.")
sys.exit(1 if errors else 0)

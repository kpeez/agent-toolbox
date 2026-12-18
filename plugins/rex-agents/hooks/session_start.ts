import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isMain } from "../scripts/is_main.ts";

const SKILL = resolve(dirname(fileURLToPath(import.meta.url)), "..", "skills", "using-rex", "SKILL.md");

function isHeadless(): boolean {
  return process.env.CLAUDE_CODE_ENTRYPOINT === "sdk-cli";
}

function main(): number {
  if (!process.env.REX_SESSION || isHeadless()) return 0;
  console.log(
    "rex-agents: Session runs in Rex. In auto or bypassPermissions mode, background Bash calls (>1.5 s) open a floating Rex pane automatically, so open no pane for them.\n" +
      `Before you open, watch, label, or wait on a Rex pane, start a multi-minute or remote job, or move a session, load rex-agents:using-rex (${SKILL}). To drive another agent session in a pane, load rex-agents:drive-agent.`,
  );
  return 0;
}

if (isMain(import.meta.url)) process.exit(main());

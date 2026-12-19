import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isMain } from "../scripts/is_main.ts";

const SKILL = resolve(dirname(fileURLToPath(import.meta.url)), "..", "skills", "using-rex", "SKILL.md");

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function readEvent(): Record<string, unknown> | null {
  try {
    const raw = readFileSync(0, "utf8").trim();
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function isAntigravity(event: Record<string, unknown> | null): boolean {
  return event !== null && (typeof event.conversationId === "string" || typeof event.hookEventName === "string");
}

function isHeadless(): boolean {
  return process.env.CLAUDE_CODE_ENTRYPOINT === "sdk-cli";
}

function main(): number {
  const event = readEvent();
  const agy = isAntigravity(event);
  if (!process.env.REX_SESSION || isHeadless()) {
    if (agy) console.log("{}");
    return 0;
  }
  if (agy) {
    const message =
      "rex-agents: Session runs in Rex. Background run_command calls (>1.5 s) open a floating Rex pane automatically, so open no pane for them. Subagents must never open, rename, or arrange Rex panes or sessions.\n" +
      `Before you open, watch, label, or wait on a Rex pane, start a multi-minute or remote job, or move a session, load using-rex (${SKILL}). To drive another agent session in a pane, load drive-agent.`;
    console.log(JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: message } }] }));
    return 0;
  }
  console.log(
    "rex-agents: Session runs in Rex. In auto or bypassPermissions mode, background Bash calls (>1.5 s) open a floating Rex pane automatically, so open no pane for them.\n" +
      `Before you open, watch, label, or wait on a Rex pane, start a multi-minute or remote job, or move a session, load rex-agents:using-rex (${SKILL}). To drive another agent session in a pane, load rex-agents:drive-agent.`,
  );
  return 0;
}

if (isMain(import.meta.url)) process.exit(main());

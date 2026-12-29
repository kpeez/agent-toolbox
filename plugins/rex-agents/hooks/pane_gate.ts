/**
 * Refuse the Rex commands that a pane script replaces, and name the script.
 * Run a pane script that waits in the background, so the agent wakes when it
 * ends and no tool timeout cuts it off.
 */

import { readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isMain } from "../scripts/is_main.ts";

const SCRIPTS = resolve(dirname(fileURLToPath(import.meta.url)), "..", "scripts");
const SHELLS = new Set(["sh", "bash", "zsh", "fish", "nu", "dash"]);
const PREFIXES = new Set(["do", "then", "else", "elif", "if", "while", "until", "!", "time", "command", "exec", "nohup", "env", "builtin", "timeout", "gtimeout", "sudo", "xargs"]);
const GLOBAL_VALUES = new Set(["-S", "--server", "-C", "--client", "--timeout", "--color"]);

/** Split shell text into simple commands, with each quoted part resolved to plain text. */
export function commands(text: string): string[][] {
  const out: string[][] = [];
  scan(text, 0, false, out);
  return out;
}

/** Read commands from `start`, and to the closing `)` when `nested`. Return the index after the last character read. */
function scan(text: string, start: number, nested: boolean, out: string[][]): number {
  const heredocs: Array<{ end: string; owner: string[] }> = [];
  let words: string[] = [];
  let word: string | null = null;
  let depth = 0;
  const endWord = (): void => {
    if (word !== null) words.push(word);
    word = null;
  };
  const endCommand = (): void => {
    endWord();
    if (words.length > 0) out.push(words);
    words = [];
  };
  /** Read `$((...))`, `$(...)`, or a backtick part that starts at `at`; return the index after it. */
  const substitution = (at: number): number => {
    if (text.startsWith("$((", at)) {
      const end = text.indexOf("))", at);
      return end < 0 ? text.length : end + 2;
    }
    if (text[at] === "$") return scan(text, at + 2, true, out);
    let i = at + 1;
    while (i < text.length && text[i] !== "`") i += text[i] === "\\" ? 2 : 1;
    out.push(...commands(text.slice(at + 1, i)));
    return i + 1;
  };

  let i = start;
  while (i < text.length) {
    const c = text[i];
    if (c === "\\") {
      if (text[i + 1] !== "\n") word = (word ?? "") + (text[i + 1] ?? "");
      i += 2;
    } else if (c === "$" && text[i + 1] === "'") {
      word ??= "";
      for (i += 2; i < text.length && text[i] !== "'"; i++) word += text[i] === "\\" ? (text[++i] ?? "") : text[i];
      i++;
    } else if (c === "'") {
      const end = text.indexOf("'", i + 1);
      const stop = end < 0 ? text.length : end;
      word = (word ?? "") + text.slice(i + 1, stop);
      i = stop + 1;
    } else if (c === '"') {
      word ??= "";
      i++;
      while (i < text.length && text[i] !== '"') {
        if (text[i] === "\\") {
          word += text[i + 1] ?? "";
          i += 2;
        } else if (text[i] === "`" || (text[i] === "$" && text[i + 1] === "(")) {
          i = substitution(i);
        } else word += text[i++];
      }
      i++;
    } else if (c === "`" || (c === "$" && text[i + 1] === "(")) {
      word ??= "";
      i = substitution(i);
    } else if (c === "#" && word === null) {
      while (i < text.length && text[i] !== "\n") i++;
    } else if (c === "<" && text[i + 1] === "<" && text[i + 2] !== "<") {
      const m = /^<<-?[ \t]*(?:'([^'\n]+)'|"([^"\n]+)"|\\?([^\s;&|()<>'"]+))/.exec(text.slice(i));
      endWord();
      if (m) heredocs.push({ end: m[1] ?? m[2] ?? m[3], owner: words });
      i += m ? m[0].length : 2;
    } else if (c === "\n") {
      endCommand();
      i++;
      for (const { end, owner } of heredocs.splice(0)) {
        const body: string[] = [];
        while (i < text.length) {
          const eol = text.indexOf("\n", i);
          const line = text.slice(i, eol < 0 ? text.length : eol);
          i = eol < 0 ? text.length : eol + 1;
          if (line.trim() === end) break;
          body.push(line);
        }
        if (SHELLS.has(basename(owner[0] ?? ""))) out.push(...commands(body.join("\n")));
      }
    } else if (c === ")" && nested && depth === 0) {
      endCommand();
      return i + 1;
    } else if (";&|(){}".includes(c)) {
      if (c === "(") depth++;
      if (c === ")") depth--;
      // `{` and `}` inside a word belong to it, as in `${x}` and `{a,b}`.
      if ((c === "{" || c === "}") && word !== null) {
        word += c;
      } else endCommand();
      i++;
    } else if (/\s/.test(c)) {
      endWord();
      i++;
    } else {
      word = (word ?? "") + c;
      i++;
    }
  }
  endCommand();
  return i;
}

/** The arguments of each `rex` call in the text, including calls inside `sh -c '...'` and `nu -c '...'`. */
export function rexCalls(text: string): string[][] {
  const calls: string[][] = [];
  for (const words of commands(text)) {
    let i = 0;
    while (i < words.length) {
      const w = words[i];
      // `env -u NAME`, `timeout -k 5 10`: skip a prefix's own options and values.
      if (PREFIXES.has(w) || /^[A-Za-z_]\w*=/.test(w) || /^\d+(\.\d+)?[smhd]?$/.test(w)) i++;
      else if (i > 0 && w.startsWith("-")) i += w === "-u" ? 2 : 1;
      else break;
    }
    // Nushell assigns with `let x = rex ...`.
    if ((words[i] === "let" || words[i] === "mut") && words[i + 2] === "=") i += 3;
    const name = basename((words[i] ?? "").replace(/^\^/, ""));
    const args = words.slice(i + 1);
    if (name === "rex") calls.push(args);
    else if (name === "eval") calls.push(...rexCalls(args.join(" ")));
    else if (SHELLS.has(name)) {
      const c = args.findIndex((a) => /^-[a-z]*c$/.test(a));
      if (c >= 0 && args[c + 1] !== undefined) calls.push(...rexCalls(args[c + 1]));
    }
  }
  return calls;
}

const RUN = `run.lua cmd='<bash command>' label='[<agent>] <task>'`;
const SEND = "send.lua block=<block> text='<text>', or keys='<key> <key>' in place of text";
const READ = "read.lua block=<block>";
const OPEN = [
  `${RUN} to run a command`,
  "start-agent.lua cmd='<agent> [flags]' label='[<agent>] <task>' to start an interactive agent",
  "watch-pane.lua cmd='<command>' label='[<agent>] <task>' to give the user a command to run",
];
const REPLACED: Record<string, string[]> = {
  run: OPEN,
  split: OPEN,
  send: [SEND],
  "send-key": [SEND],
  capture: [READ],
  "block send": [SEND],
  "block send-key": [SEND],
  "block capture": [READ],
  "block call write": [SEND],
  "window new": OPEN,
};

/** The scripts to use in place of this call, or null when the call may run. */
export function replacedBy(args: string[]): string[] | null {
  const dashes = args.indexOf("--");
  const own = dashes < 0 ? args : args.slice(0, dashes);
  if (own.includes("--help") || own.includes("-h")) return null;
  let i = 0;
  while (i < own.length && own[i].startsWith("-")) i += GLOBAL_VALUES.has(own[i]) ? 2 : 1;
  const [group, name] = own.slice(i);
  if (group === "block" && name === "call" && own.includes("write")) return REPLACED["block call write"];
  return REPLACED[group === "block" || group === "window" ? `${group} ${name}` : group] ?? null;
}

/** The pane script a `rex do` call runs, or null. A script of the same name elsewhere is not one. */
export function paneScript(args: string[]): string | null {
  if (!args.includes("do") || args.includes("--help") || args.includes("-h")) return null;
  const path = args.find((a) => a.endsWith(".lua")) ?? "";
  return basename(dirname(path)) === "scripts" ? basename(path) : null;
}

const MONITOR_MS = 1_800_000;
const WAITS = new Set(["run.lua", "send.lua", "start-agent.lua", "wait-status.lua", "watch-pane.lua"]);

function refusal(scripts: string[]): string {
  return (
    `Use a pane script, which targets the right session, waits, and cleans up:\n` +
    scripts.map((s) => `  rex do ${join(SCRIPTS, "")}${s}`).join("\n") +
    `\nFor a pane on another host, add host=<host>. Load the using-rex skill for the other arguments.`
  );
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function decide(data: unknown, env: Record<string, string | undefined>): unknown {
  if (!isRecord(data)) return null;
  const agy = isRecord(data.toolCall) ? data.toolCall : null;
  const raw = agy ? agy.args : data.tool_input;
  const input = isRecord(raw) ? raw : {};
  const command = agy ? input.CommandLine : input.command;
  if (typeof command !== "string" || !env.REX_BLOCK || env.REX_AGENTS_GATE === "0") return agy ? { decision: "allow" } : null;
  const calls = rexCalls(command);
  // Codex has no background option, and can inherit CLAUDECODE from a parent session.
  const fromClaudeCode = String(data.tool_use_id ?? "").startsWith("toolu_");
  const deny = (reason: string): unknown =>
    agy
      ? { decision: "deny", reason }
      : { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } };

  const scripts = calls.flatMap((c) => replacedBy(c) ?? []);
  if (scripts.length > 0) return deny(refusal([...new Set(scripts)]));
  if (agy) return { decision: "allow" };
  if (data.tool_name === "Monitor" && calls.some((c) => WAITS.has(paneScript(c) ?? ""))) {
    // A Monitor ends after 5 minutes by default, and the pane is then unwatched.
    if (typeof input.timeout_ms === "number" && input.timeout_ms >= MONITOR_MS) return null;
    return { hookSpecificOutput: { hookEventName: "PreToolUse", updatedInput: { ...input, timeout_ms: MONITOR_MS } } };
  }
  if (data.tool_name !== "Bash" || !fromClaudeCode) return null;

  for (const call of calls) {
    if (paneScript(call) === "watch-pane.lua" && !call.some((a) => /\bonce"?\s*[=:]\s*true\b/.test(a))) {
      return deny("Run watch-pane.lua with the Monitor tool, so each event wakes you, or add once=true to stop after the first command.");
    }
  }
  if (input.run_in_background !== true && calls.some((c) => WAITS.has(paneScript(c) ?? ""))) {
    return { hookSpecificOutput: { hookEventName: "PreToolUse", updatedInput: { ...input, run_in_background: true } } };
  }
  return null;
}

if (isMain(import.meta.url)) {
  const out = decide(JSON.parse(readFileSync(0, "utf8")), process.env);
  if (out) console.log(JSON.stringify(out));
}

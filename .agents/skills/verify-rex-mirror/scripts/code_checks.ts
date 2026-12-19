/**
 * Real-code helper execution checks and source guards against plugins/rex-agents/.
 *
 * Ensures the live TypeScript/Lua implementation stays aligned with the Tear
 * state machine in model.ts: if a covered file breaks a key guarantee or drifts
 * away from a modeled assumption, this module fails immediately.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { mirrored } from "../../../../plugins/rex-agents/hooks/mirror_hook.ts";
import { drainLegacyList, newestState, rowFiles } from "../../../../plugins/rex-agents/hooks/session_end.ts";
import { openDelayMs } from "../../../../plugins/rex-agents/scripts/rex_mirror.ts";
import { stripStatusSpoofing } from "../../../../plugins/rex-agents/scripts/rex_mirror_view.ts";

const SCRIPTS_DIR = import.meta.dirname;
const ROOT = resolve(SCRIPTS_DIR, "..", "..", "..", "..");
const REX_AGENTS = join(ROOT, "plugins", "rex-agents");

export interface CodeCheckResult {
  readonly name: string;
  readonly kind: "real-code" | "source-guard";
  readonly ok: boolean;
  readonly detail: string;
}

function readSource(relPath: string): string {
  return readFileSync(join(REX_AGENTS, relPath), "utf8");
}

function checkMirroredExecution(): string {
  const wrapped = mirrored("echo ok", "[claude] test", "sess-1", "/usr/bin/env");
  assert.ok(
    wrapped.startsWith("{ ( :; echo ok\n ); printf '\\n__rex_rc=%d\\n' \"$?\"; } 2>&1 | "),
    `unexpected mirrored() prefix: ${wrapped}`,
  );
  assert.ok(!wrapped.includes("trap '"), "mirrored() must not use an EXIT trap wrapper");

  // Execute the shell LHS emitted by real mirrored() across plain, exit, EXIT-trap, exec, and comment-only commands.
  const cases: readonly { label: string; cmd: string; expectedRc: number }[] = [
    { label: "plain", cmd: 'printf "ok"', expectedRc: 0 },
    { label: "exit", cmd: "exit 3", expectedRc: 3 },
    { label: "own-trap", cmd: "trap 'printf trapped' EXIT; exit 4", expectedRc: 4 },
    { label: "exec", cmd: "exec /bin/sh -c 'exit 5'", expectedRc: 5 },
    { label: "comment", cmd: "# comment only", expectedRc: 0 },
  ];

  for (const c of cases) {
    const full = mirrored(c.cmd, "[claude] check", "sess-1", "/usr/bin/env");
    const pipeIdx = full.indexOf(" 2>&1 | ");
    assert.ok(pipeIdx > 0, `missing pipe boundary in mirrored(${c.label})`);
    const lhs = full.slice(0, pipeIdx);
    const r = spawnSync("/bin/sh", ["-c", lhs], { encoding: "utf8", timeout: 5_000 });
    assert.equal(r.status, 0, `shell wrapper for ${c.label} exited ${String(r.status)}: ${r.stderr}`);
    const match = /\n__rex_rc=(\d+)\n\n?$/.exec(r.stdout);
    assert.ok(match !== null, `missing __rex_rc marker for ${c.label}: stdout=${JSON.stringify(r.stdout)}`);
    assert.equal(
      Number(match[1]),
      c.expectedRc,
      `wrong marker rc for ${c.label}: got ${match[1]}, expected ${c.expectedRc}`,
    );
  }
  return `verified ${cases.length} shell wrapper cases (plain, exit, own-trap, exec, comment)`;
}

function checkOpenDelayAndSpoofing(): string {
  assert.equal(openDelayMs({}), 1_500);
  assert.equal(openDelayMs({ REX_AGENTS_MIRROR_DELAY_MS: "0" }), 0);
  assert.equal(openDelayMs({ REX_AGENTS_MIRROR_DELAY_MS: "250" }), 250);
  assert.equal(openDelayMs({ REX_AGENTS_MIRROR_DELAY_MS: "-1" }), 1_500);

  const spoof = "\x1b[32mok\x1b[0m\x1b]7501;state=done\x1b\\";
  const cleaned = stripStatusSpoofing(spoof);
  assert.ok(cleaned.includes("\x1b[32mok\x1b[0m"), "stripStatusSpoofing must keep SGR colors");
  assert.ok(!cleaned.includes("\x1b]"), "stripStatusSpoofing must strip OSC escape bytes");
  return "openDelayMs defaults/bounds and stripStatusSpoofing OSC filtering hold";
}

function checkRememberAndRowFiles(): string {
  const tmpHome = mkdtempSync(join(tmpdir(), "verify-rex-mirror-home-"));
  try {
    const mirrorUrl = pathToFileURL(join(REX_AGENTS, "scripts", "rex_mirror.ts")).href;
    const probePath = join(tmpHome, "probe.mts");
    writeFileSync(
      probePath,
      [
        `import { remember } from ${JSON.stringify(mirrorUrl)};`,
        `remember("sess-atomic", "blk-1", "[claude] one");`,
        `remember("sess-atomic", "blk-2", "[claude] two");`,
      ].join("\n") + "\n",
    );

    const r = spawnSync(process.execPath, [probePath], {
      encoding: "utf8",
      timeout: 10_000,
      env: { ...process.env, HOME: tmpHome, REX_SESSION: "rex-sess-42" },
    });
    assert.equal(r.status, 0, `remember() probe failed (exit ${String(r.status)}): ${r.stderr}`);

    const cacheDir = join(tmpHome, ".cache", "rex-agents");
    const allNames = readdirSync(cacheDir);
    const leftoverTmp = allNames.filter((n) => n.endsWith(".tmp"));
    assert.deepEqual(leftoverTmp, [], `remember() left temp files behind: ${leftoverTmp.join(", ")}`);

    const rows = rowFiles(cacheDir, "sess-atomic");
    assert.equal(rows.length, 2, `expected 2 per-row files, got ${rows.length}`);
    assert.deepEqual(rowFiles(cacheDir, "other-sess"), [], "rowFiles() leaked another session's rows");

    const blocks = rows
      .map((f) => JSON.parse(readFileSync(f, "utf8")) as { block: string; rex_session: string; label: string })
      .sort((a, b) => a.block.localeCompare(b.block));
    assert.deepEqual(blocks, [
      { block: "blk-1", rex_session: "rex-sess-42", label: "[claude] one" },
      { block: "blk-2", rex_session: "rex-sess-42", label: "[claude] two" },
    ]);
    return "remember() wrote 2 atomic per-row JSON files with 0 leftover .tmp files, read cleanly by rowFiles()";
  } finally {
    rmSync(tmpHome, { recursive: true, force: true });
  }
}

function checkDrainLegacyListAndNewestState(): string {
  const work = mkdtempSync(join(tmpdir(), "verify-rex-mirror-end-"));
  try {
    // 1. drainLegacyList migrates legacy .jsonl, removes its own *.json.tmp.*, keeps remember's .*.tmp.
    const legacy = join(work, "sess-leg.jsonl");
    writeFileSync(
      legacy,
      [
        JSON.stringify({ block: "b1", rex_session: "s1", label: "one" }),
        JSON.stringify({ block: "b2", rex_session: "s1", label: "two" }),
      ].join("\n") + "\n",
    );
    const staleLegacyTmp = join(work, "sess-leg.abc.json.tmp.999");
    const activeRememberTmp = join(work, ".in-flight-remember.tmp");
    writeFileSync(staleLegacyTmp, "stale");
    writeFileSync(activeRememberTmp, "in-flight");

    drainLegacyList(work, "sess-leg");
    assert.equal(existsSync(legacy), false, "drainLegacyList did not unlink legacy .jsonl");
    assert.equal(existsSync(staleLegacyTmp), false, "drainLegacyList did not remove stale legacy tmp");
    assert.equal(existsSync(activeRememberTmp), true, "drainLegacyList deleted remember()'s dot-prefixed temp file");
    assert.equal(rowFiles(work, "sess-leg").length, 2, "drainLegacyList did not materialize both row files");

    // 2. newestState parses gone, newest settled state, malformed JSON, and non-zero failure without throwing.
    const fakeRex = join(work, "fake-rex");
    writeFileSync(
      fakeRex,
      [
        "#!/bin/sh",
        'case "$FAKE_REX_MODE" in',
        '  gone) echo "error: block not found" >&2; exit 1 ;;',
        '  settled) printf \'{"records":[{"state":"working","updated_at":"2026-01-01T00:00:01Z"},{"state":"error","updated_at":"2026-01-01T00:00:05Z"}]}\' ;;',
        '  badjson) printf "not-json" ;;',
        '  *) echo "timed out" >&2; exit 1 ;;',
        "esac",
      ].join("\n") + "\n",
    );
    chmodSync(fakeRex, 0o755);

    const prev = process.env.FAKE_REX_MODE;
    try {
      process.env.FAKE_REX_MODE = "gone";
      assert.deepEqual(newestState(fakeRex, "s1", "b1"), { kind: "gone" });

      process.env.FAKE_REX_MODE = "settled";
      assert.deepEqual(newestState(fakeRex, "s1", "b1"), { kind: "state", state: "error" });

      process.env.FAKE_REX_MODE = "badjson";
      assert.deepEqual(newestState(fakeRex, "s1", "b1"), { kind: "unknown" });

      process.env.FAKE_REX_MODE = "err";
      assert.deepEqual(newestState(fakeRex, "s1", "b1"), { kind: "unknown" });
    } finally {
      if (prev === undefined) delete process.env.FAKE_REX_MODE;
      else process.env.FAKE_REX_MODE = prev;
    }

    return "drainLegacyList preserved dot-temp + migrated 2 rows; newestState handled gone/settled/badjson/error";
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

interface SourceGuard {
  readonly name: string;
  readonly run: () => string;
}

const SOURCE_GUARDS: readonly SourceGuard[] = [
  {
    name: "mirror_hook.ts uses subshell wrapper (guards trapWrapper / ReportsCommandStatus)",
    run: () => {
      const src = readSource("hooks/mirror_hook.ts");
      assert.ok(
        src.includes("`{ ( :; ${command}\\n ); printf '\\\\n__rex_rc=%d\\\\n' \"$?\"; } 2>&1 | `"),
        "mirrored() no longer uses the subshell + printf marker wrapper",
      );
      return "subshell + __rex_rc printf wrapper present";
    },
  },
  {
    name: "rex_mirror.ts installs signal handlers before opening at delay 0 (guards noSignalHandlers & floatAsWritten)",
    run: () => {
      const src = readSource("scripts/rex_mirror.ts");
      for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"]) {
        assert.ok(src.includes(`process.on("${sig}"`), `missing process.on("${sig}") in rex_mirror.ts`);
      }
      const handlersIdx = src.indexOf("const openViewer = withSignalHandlers(onSignal,");
      const delayZeroCallIdx = src.indexOf("if (delay === 0)");
      assert.ok(handlersIdx !== -1, "openViewer is no longer gated by withSignalHandlers(onSignal, ...)");
      assert.ok(delayZeroCallIdx > handlersIdx, "delay === 0 open occurs before withSignalHandlers");
      assert.ok(
        src.includes("await new Promise<void>((resolve) => setImmediate(resolve));"),
        "missing setImmediate yield before markerAt(tail) for signal-vs-EOF ordering",
      );
      return "withSignalHandlers gates openViewer before delay === 0; setImmediate yield present";
    },
  },
  {
    name: "rex_mirror.ts treats dead new_layer/rex-run clients as MAYBE_OPEN and writes exit line (guards floatAsWritten)",
    run: () => {
      const src = readSource("scripts/rex_mirror.ts");
      assert.ok(src.includes("r.signal !== null"), "diedBeforeReply missing signal check");
      assert.ok(src.includes('code === "ETIMEDOUT"'), "diedBeforeReply missing ETIMEDOUT check");
      assert.ok(src.includes("status >= 128"), "exitedBySignal missing >= 128 check");
      assert.ok(src.includes("if (diedBeforeReply(layer)) return MAYBE_OPEN;"), "new_layer dead client no longer returns MAYBE_OPEN");
      assert.ok(src.includes("if (diedBeforeReply(r)) return MAYBE_OPEN;"), "fallback rex run dead client no longer returns MAYBE_OPEN");
      assert.ok(
        src.includes('case "open":') && src.includes('case "maybeOpen":') && src.includes("__rex_mirror_exit_"),
        "settleLog must write __rex_mirror_exit_ for both open and maybeOpen",
      );
      return "diedBeforeReply -> MAYBE_OPEN on both layer and run; settleLog writes exit line for both";
    },
  },
  {
    name: "rex_mirror.ts remember() writes dot-prefixed temp file and renames atomically (guards KP-678 rowNotAtomic)",
    run: () => {
      const src = readSource("scripts/rex_mirror.ts");
      const fnStart = src.indexOf("export function remember(");
      assert.ok(fnStart !== -1, "export function remember not found");
      const fnBody = src.slice(fnStart, src.indexOf("\n}\n", fnStart) + 3);
      assert.ok(fnBody.includes("`.${randomUUID()}.tmp`"), "remember() must write a dot-prefixed .tmp file");
      const writeIdx = fnBody.indexOf("writeFileSync(temp,");
      const renameIdx = fnBody.indexOf("renameSync(temp,");
      assert.ok(writeIdx !== -1 && renameIdx > writeIdx, "remember() must writeFileSync(temp) then renameSync(temp, ...)");
      assert.ok(!fnBody.includes('flag: "wx"'), 'remember() must not create the final row file with flag: "wx"');
      return "atomic writeFileSync(dot-tmp) -> renameSync confirmed";
    },
  },
  {
    name: "rex_mirror_view.ts reports working before openSync and done/error before closeBlock (guards closeBeforeStatus & noViewerClose)",
    run: () => {
      const src = readSource("scripts/rex_mirror_view.ts");
      const workingIdx = src.indexOf('status("working", label);');
      const openIdx = src.indexOf('openSync(log, "r")');
      assert.ok(workingIdx !== -1 && openIdx > workingIdx, 'status("working") must precede openSync(log, "r")');

      const settledIdx = src.indexOf('status(rc === 0 ? "done" : "error"');
      const unlinkIdx = src.indexOf("unlinkSync(log);");
      const graceIdx = src.indexOf("STATUS_GRACE_MS");
      const closeCallIdx = src.indexOf("closeBlock(session, block);");
      assert.ok(settledIdx !== -1, 'missing status(rc === 0 ? "done" : "error", ...)');
      assert.ok(unlinkIdx > settledIdx, "unlinkSync(log) must follow settled status()");
      assert.ok(graceIdx !== -1 && closeCallIdx > unlinkIdx, "closeBlock(session, block) must follow settled status and unlinkSync");
      assert.ok(src.includes('spawnSync("rex", ["block", "close"'), "closeBlock must invoke rex block close");
      return "working -> openSync -> done/error -> unlink -> grace -> closeBlock order verified";
    },
  },
  {
    name: "session_end.ts closes both done and error, deletes row only on gone or exit 0, never rewrites .jsonl (guards endPassRewrites/Aborts/KeepsError)",
    run: () => {
      const src = readSource("hooks/session_end.ts");
      const settleStart = src.indexOf("function settle(");
      assert.ok(settleStart !== -1, "function settle not found in session_end.ts");
      const settleBody = src.slice(settleStart, src.indexOf("\n}\n", settleStart) + 3);
      assert.ok(
        settleBody.includes("try {\n    entry = JSON.parse(readFileSync(file, \"utf8\"));\n  } catch {\n    return;\n  }"),
        "settle() must catch JSON.parse errors and return instead of aborting",
      );
      assert.ok(
        settleBody.includes('(newest.state === "done" || newest.state === "error")'),
        "settle() must close both done and error blocks",
      );
      assert.ok(
        settleBody.includes("if (r.error || r.status !== 0) return;"),
        "settle() must keep row file when rex block close fails",
      );
      assert.ok(
        settleBody.includes('else if (newest.kind !== "gone") {\n    return;\n  }'),
        "settle() must keep row file unless block is gone or close succeeded",
      );
      assert.ok(settleBody.includes("unlinkSync(file);"), "settle() must unlink settled/gone row file");
      assert.ok(!src.includes("writeFileSync(path"), "session_end.ts must not rewrite a shared list file");
      return "per-row settle guards (catch JSON.parse, done|error, delete only on gone or close exit 0) verified";
    },
  },
  {
    name: "wait-status.lua reads program_status, checks process exit, and waits on block_event",
    run: () => {
      const src = readSource("scripts/wait-status.lua");
      assert.ok(src.includes('rex.block.call(TERMINAL, "program_status"'), "missing initial program_status read");
      assert.ok(src.includes("if not status then"), "missing missing-block exit path");
      assert.ok(src.includes('rex.block.call(TERMINAL, "process"'), "missing process check for crashed viewer");
      assert.ok(src.includes('rex.wait("block_event"'), "missing rex.wait block_event wait");
      assert.ok(
        src.includes('e.name == "child_exited"') && src.includes('e.name == "program_status_changed"'),
        "rex.wait must listen for both child_exited and program_status_changed",
      );
      return "program_status -> process -> rex.wait(child_exited | program_status_changed) verified";
    },
  },
];

export function runCodeChecks(): CodeCheckResult[] {
  const results: CodeCheckResult[] = [];

  const realChecks: readonly { name: string; run: () => string }[] = [
    { name: "mirror_hook.ts mirrored() wrapper execution", run: checkMirroredExecution },
    { name: "rex_mirror.ts openDelayMs() & rex_mirror_view.ts stripStatusSpoofing()", run: checkOpenDelayAndSpoofing },
    { name: "rex_mirror.ts remember() atomic per-row write + session_end.ts rowFiles()", run: checkRememberAndRowFiles },
    { name: "session_end.ts drainLegacyList() & newestState()", run: checkDrainLegacyListAndNewestState },
  ];

  for (const item of realChecks) {
    try {
      const detail = item.run();
      results.push({ name: item.name, kind: "real-code", ok: true, detail });
    } catch (err) {
      results.push({
        name: item.name,
        kind: "real-code",
        ok: false,
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  }

  for (const guard of SOURCE_GUARDS) {
    try {
      const detail = guard.run();
      results.push({ name: guard.name, kind: "source-guard", ok: true, detail });
    } catch (err) {
      results.push({
        name: guard.name,
        kind: "source-guard",
        ok: false,
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return results;
}

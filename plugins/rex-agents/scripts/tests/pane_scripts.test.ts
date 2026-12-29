import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPTS = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REX = spawnSync("sh", ["-c", "command -v rex"], { encoding: "utf8" }).stdout.trim();
const live = REX !== "" && spawnSync(REX, ["do", "-e", "return 1"], { timeout: 10_000 }).status === 0;
const skip = live ? false : "needs rex and its server";

// The scripts run in the real `rex do`. The `rex` commands they start reach this stand-in, so no pane opens.
const FAKE = `#!/bin/sh
printf '%s\\n' "$*" >> "$FAKE_DIR/calls"
case "$*" in
*"block call"*process) printf '{"last_exit":%s,"foreground":{"pid":1,"name":"%s"}}' "$LAST_EXIT" "$PROGRAM" ;;
*"block call"*program_status) printf '{"records":[]}' ;;
*"block inspect"*) printf '{"block":{"label":"%s"}}' "$LABEL" ;;
*"block close"*) exit "$CLOSE" ;;
*"wait-status.lua"*) printf '%s' "$WAITED" ;;
run*) printf '{"block_ids":["block:new"]}' ;;
capture*) printf 'line one\\nline two\\n' ;;
esac
`;

function script(name: string, args: string[], env: Record<string, string> = {}): { status: number | null; stdout: string; stderr: string; calls: string[] } {
  const dir = mkdtempSync(join(tmpdir(), "pane-scripts-"));
  try {
    writeFileSync(join(dir, "rex"), FAKE);
    chmodSync(join(dir, "rex"), 0o755);
    const r = spawnSync(REX, ["do", join(SCRIPTS, name), ...args], {
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, FAKE_DIR: dir, LAST_EXIT: "null", PROGRAM: "editor", LABEL: "[claude] x", CLOSE: "0", WAITED: "{}",...env },
      encoding: "utf8",
      timeout: 20_000,
    });
    const log = join(dir, "calls");
    return { status: r.status, stdout: r.stdout, stderr: r.stderr, calls: existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [] };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const closed = (calls: string[]): boolean => calls.some((c) => c.startsWith("block close"));

test("run.lua prints the output, returns the exit code, and closes its pane last", { skip }, () => {
  const r = script("run.lua", ["block=block:a"], { LAST_EXIT: '{"exit_code":7}' });
  assert.equal(r.status, 7);
  assert.equal(r.stdout, "running in block:a\nline one\nline two\nexit code 7\n");
  assert.equal(r.calls.at(-1), "block close -s block:a block:a");
});

test("run.lua keeps the exit code when the close fails, and leaves a user's pane open", { skip }, () => {
  assert.equal(script("run.lua", ["block=block:a"], { LAST_EXIT: '{"exit_code":7}', CLOSE: "1" }).status, 7);
  const user = script("run.lua", ["block=block:a"], { LAST_EXIT: '{"exit_code":0}', LABEL: "my shell" });
  assert.equal(user.status, 0);
  assert.ok(!closed(user.calls));
});

test("run.lua leaves a running command alone when the wait breaks", { skip }, () => {
  const r = script("run.lua", ["block=block:a"]);
  assert.equal(r.status, 2);
  assert.ok(!closed(r.calls));
});

test("send.lua passes text that looks like an option", { skip }, () => {
  const r = script("send.lua", ["block=block:a", "text=-h"]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.calls.includes("send --submit -s block:a -b block:a -- -h"));
});

test("send.lua refuses text that Rex can change", { skip }, () => {
  for (const text of ["3.10", "1e3", "1.0", '{"a":1}']) {
    const r = script("send.lua", ["block=block:a", `text=${text}`]);
    assert.equal(r.status, 1, text);
    assert.ok(!r.calls.some((c) => c.startsWith("send")), text);
  }
  const quoted = script("send.lua", ["--args", '{"block":"block:a","text":"3.10"}']);
  assert.ok(quoted.calls.includes("send --submit -s block:a -b block:a -- 3.10"));
});

test("send.lua hands a shell pane to the watch, with the host and the time limit", { skip }, () => {
  const r = script("send.lua", ["block=block:a", "text=ls", "host=h", "timeout=9"], { PROGRAM: "zsh" });
  const watch = r.calls.find((c) => c.includes("watch-pane.lua")) ?? "";
  assert.ok(watch.startsWith("-S h do -s block:a "), watch);
  assert.deepEqual(JSON.parse(watch.slice(watch.indexOf("{"))), { block: "block:a", cmd: "ls", timeout: 9, host: "h", attached: true });
});

test("watch-pane.lua attaches to the session and host of the pane it is given", { skip }, () => {
  const r = script("watch-pane.lua", ["block=block:a", "host=h", "once=true"]);
  assert.ok(r.calls[0].startsWith("-S h do -s block:a "), r.calls[0]);
  assert.deepEqual(JSON.parse(r.calls[0].slice(r.calls[0].indexOf("{"))), { block: "block:a", host: "h", once: true, attached: true });
});

test("watch-pane.lua opens no local pane for a command meant for another host", { skip }, () => {
  const r = script("watch-pane.lua", ["cmd=reboot", "host=h", "label=[claude] x"]);
  assert.equal(r.status, 1);
  assert.deepEqual(r.calls, []);
});

test("watch-pane.lua types no command that a shell would run before Enter", { skip }, () => {
  for (const cmd of ["cd /x\nsudo reboot", "sudo reboot\n", "sudo reboot\r"]) {
    const r = script("watch-pane.lua", ["--args", JSON.stringify({ cmd, label: "[claude] x" })]);
    assert.equal(r.status, 1, JSON.stringify(cmd));
    assert.deepEqual(r.calls, []);
  }
});

test("start-agent.lua succeeds only for an agent that is ready", { skip }, () => {
  const start = (WAITED: string) => script("start-agent.lua", ["cmd=claude", "label=[claude] x", "beside=block:a"], { WAITED });
  const ready = start('{"event":"status","state":"idle"}');
  assert.equal(ready.status, 0, ready.stderr);
  assert.equal(ready.stdout, "block:new\n");
  assert.equal(start('{"event":"status","state":"blocked"}').status, 1);
  const dead = start('{"event":"child_exited","exit_code":127}');
  assert.equal(dead.status, 1);
  assert.ok(closed(dead.calls));
});

test("read.lua prints the screen and what runs there", { skip }, () => {
  assert.equal(script("read.lua", ["block=block:a", "lines=1"]).stdout, "[last 1 of 2 lines]\nline two\n[running editor]\n");
});

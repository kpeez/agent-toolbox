import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const PLUGIN = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const GATE = join(PLUGIN, "hooks", "pane-gate.sh");
const SCRIPTS = join(PLUGIN, "scripts");

type Output = {
  decision?: string;
  hookSpecificOutput?: { permissionDecision?: string; permissionDecisionReason?: string; updatedInput?: Record<string, unknown> };
} | null;

function gate(event: unknown, env: Record<string, string> = {}): Output {
  const r = spawnSync("sh", [GATE], {
    input: JSON.stringify(event),
    env: { PATH: process.env.PATH, HOME: process.env.HOME, REX_BLOCK: "block:x", ...env },
    encoding: "utf8",
    timeout: 30_000,
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout === "" ? null : JSON.parse(r.stdout);
}
const bash = (command: string, extra: Record<string, unknown> = {}, env: Record<string, string> = {}): Output =>
  gate({ tool_name: "Bash", tool_use_id: "toolu_1", cwd: "/", tool_input: { command, ...extra } }, env);

test("refuses a raw pane command in any shell form, and names its script", () => {
  const refused: Array<[string, string]> = [
    ["rex run -- make", "run.lua"],
    ["cd /x && rex -S fox run -s a --wait -- make", "run.lua"],
    ["B=$(rex split --json -- htop | jq -r .x)", "start-agent.lua"],
    ['echo "$(rex capture -b b1)"', "read.lua"],
    ["rex send --submit -b b1 'ls'", "send.lua"],
    ["timeout 5 rex send-key -b b1 enter", "send.lua"],
    ["for b in a b; do rex capture -b $b; done", "read.lua"],
    ["nu -c 'let s = (rex capture -b b1); $s'", "read.lua"],
    ["bash -lc 'rex run -- make'", "run.lua"],
    ["bash <<'EOF'\nrex run -- make\nEOF", "run.lua"],
    ["rex block capture -b b1", "read.lua"],
    ["rex block call -s b1 -b b1 write '{}'", "send.lua"],
    ["rex block call -s b1 -b b1 input '{}'", "send.lua"],
    ["rex block new x", "run.lua"],
    ["rex run -- tool --help", "run.lua"],
    ["rex window new x -- make", "run.lua"],
    ["timeout -k 5 10 rex run -- x", "run.lua"],
    ["env -u A rex capture -b b", "read.lua"],
    ["eval 'rex run -- x'", "run.lua"],
    ["jq . <<< '{}'\nrex run -- make", "run.lua"],
    ["make 2>&1 | tail; rex run -- x", "run.lua"],
    ["2>&1 rex run -- x", "run.lua"],
    ["nice -n 5 rex run -- x", "run.lua"],
    ["timeout --signal KILL 5 rex run -- x", "run.lua"],
    ["timeout -s KILL 5 rex run -- x", "run.lua"],
    ["echo b | xargs -I % rex capture -b %", "read.lua"],
    ["sudo -u me rex run -- x", "run.lua"],
    ["cat <<EOF\n$(rex capture -b b)\nEOF", "read.lua"],
    ["env bash <<'EOF'\nrex run -- x\nEOF", "run.lua"],
    ["x=$(cat <<'EOF'\n1) don't\nEOF\n); rex run -- x", "run.lua"],
  ];
  for (const [command, script] of refused) {
    const out = bash(command)?.hookSpecificOutput;
    assert.equal(out?.permissionDecision, "deny", command);
    const paths = [...(out?.permissionDecisionReason ?? "").matchAll(/rex do (\S+\.lua)/g)].map((m) => m[1]);
    assert.ok(paths.includes(join(SCRIPTS, script)), command);
    for (const path of paths) assert.ok(existsSync(path), path);
  }
});

test("allows every other command", () => {
  for (const command of [
    "rex block ls --json",
    "rex block close -s b1 b1",
    "rex run --help",
    "rex wait b1",
    "rex do -e 'return 1'",
    "rg 'rex run' docs",
    "git commit -m 'stop using rex run; rex send'",
    "cat > a.md <<'EOF'\nrex run -- make\nEOF",
    "ssh fox 'rex capture -b b1'",
    "echo hi # rex run",
    "rex do scripts/read.lua block=b1",
    "git commit -m \"$(cat <<'EOF'\nfeat: gate\n\n1) refuse `rex run` calls\n2) name the script\nEOF\n)\"",
    "gh pr create --body \"$(cat <<'EOF'\n## Summary\na) `rex capture` is refused :)\nEOF\n)\"",
    "git commit -m \"$(cat <<'EOF'\nfix: don't\nEOF\n)\" -m \"see\nrex run -- make\"",
    "echo $'it\\'s; rex run x'",
    "sudo echo rex run",
    "echo >&2 rex run failed",
    "git log 2>&1 rex run",
    "make &> rex run",
    "bash ./save.sh <<'EOF'\nrex run -- x\nEOF",
    "bash -c 'cat > f' <<'EOF'\nrex run -- x\nEOF",
    "cat > a.md <<'EOF'\n  cat <<EOF\n  EOF\nrex run -- x\nEOF",
    "xargs rg rex",
    "cat <<EOF\nrex run -- make\nEOF",
    "echo $((1<<2))\nrex ls",
  ]) assert.equal(bash(command), null, command);
});

test("off outside Rex and with REX_AGENTS_GATE=0", () => {
  assert.equal(bash("rex run -- make", {}, { REX_BLOCK: "" }), null);
  assert.equal(bash("rex run -- make", {}, { REX_AGENTS_GATE: "0" }), null);
});

test("a pane script that waits runs in the background, and keeps its other input", () => {
  const command = `rex do ${SCRIPTS}/run.lua cmd='make' label='[claude] build'`;
  assert.deepEqual(bash(command, { description: "Build" })?.hookSpecificOutput, {
    hookEventName: "PreToolUse",
    updatedInput: { command, description: "Build", run_in_background: true },
  });
  assert.equal(bash(command, { run_in_background: true }), null);
  assert.equal(gate({ tool_name: "Bash", tool_use_id: "call_1", tool_input: { command } }, { CLAUDECODE: "1" }), null, "Codex has no background option");
  for (const other of ["./examples/run.lua", "./scripts/run.lua", "/other/scripts/watch-pane.lua"]) {
    assert.equal(bash(`rex do ${other}`), null, "another script of the same name");
  }
  const relative = gate({ tool_name: "Bash", tool_use_id: "toolu_1", cwd: PLUGIN, tool_input: { command: "rex do scripts/run.lua cmd=ls" } });
  assert.equal(relative?.hookSpecificOutput?.updatedInput?.run_in_background, true);
});

test("a watch must wake the agent", () => {
  const command = `rex do ${SCRIPTS}/watch-pane.lua block=b1`;
  assert.equal(bash(command)?.hookSpecificOutput?.permissionDecision, "deny");
  assert.notEqual(bash(`rex do ${SCRIPTS}/watch-pane.lua --args '{"block":"b","once":true}'`)?.hookSpecificOutput?.permissionDecision, "deny");
  assert.equal(bash(`${command} once=true`)?.hookSpecificOutput?.updatedInput?.run_in_background, true);
  const monitor = (timeout_ms: number): Output => gate({ tool_name: "Monitor", tool_input: { command, timeout_ms } });
  assert.equal(monitor(300_000)?.hookSpecificOutput?.updatedInput?.timeout_ms, 1_800_000);
  assert.equal(monitor(1_800_000), null);
});

test("Antigravity always gets a decision", () => {
  const agy = (CommandLine: string): Output => gate({ toolCall: { name: "run_command", args: { CommandLine } } });
  assert.equal(agy("rex run -- make")?.decision, "deny");
  assert.equal(agy("rex ls")?.decision, "allow");
  assert.equal(agy("make")?.decision, "allow");
});

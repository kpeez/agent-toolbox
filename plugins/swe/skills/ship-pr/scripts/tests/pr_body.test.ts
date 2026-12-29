import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { check, parseVerificationRecord, render } from "../pr_body.ts";

const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "pr_body.ts");
const GATE = resolve(dirname(SCRIPT), "..", "..", "..", "hooks", "pr-body-gate.sh");
const TEMPLATE = resolve(dirname(SCRIPT), "..", "templates", "pr-body.md");
const LIVE_HEAD = "d".repeat(40);
const LIVE_BASE = "b".repeat(40);
const SAMPLE_DIFF = "diff --git a/a.txt b/a.txt\nindex 1111111..2222222 100644\n--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-old\n+new\n";
const REBASED_DIFF = SAMPLE_DIFF.replace("+new", "+rebased");

function withTemp(fn: (root: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), "pr-body-"));
  try { fn(root); } finally { rmSync(root, { recursive: true, force: true }); }
}

function git(cwd: string, ...args: string[]): string {
  const res = spawnSync("git", args, { cwd, encoding: "utf-8" });
  assert.equal(res.status, 0, `git ${args.join(" ")} failed: ${res.stderr}`);
  return res.stdout.trim();
}

function initRepo(root: string, originHead: string | null = "main", ghStack = false): string {
  const repo = join(root, "repo");
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-b", "main");
  git(repo, "config", "user.email", "test@example.com");
  git(repo, "config", "user.name", "Test");
  writeFileSync(join(repo, "README.md"), "hello\n", "utf-8");
  git(repo, "add", "README.md");
  git(repo, "commit", "-m", "initial");
  if (originHead !== null) {
    const sha = git(repo, "rev-parse", "HEAD");
    git(repo, "update-ref", `refs/remotes/origin/${originHead}`, sha);
    git(repo, "symbolic-ref", "refs/remotes/origin/HEAD", `refs/remotes/origin/${originHead}`);
  }
  if (ghStack) writeFileSync(join(repo, ".git", "gh-stack"), "", "utf-8");
  return repo;
}

function writeValidBody(dir: string, overrides: { summary?: string; evidence?: string } = {}): string {
  const body = [
    "## Summary", "", overrides.summary ?? "Each save rewrites the whole cache.", "",
    "## Evidence", "", overrides.evidence ?? "Before: 4 s. After: 0.2 s.", "",
    "## Risk", "", "**Reversible:** yes", "", "**Blast Radius:** local", "",
  ].join("\n");
  const path = join(dir, "body.md");
  writeFileSync(path, body, "utf-8");
  return path;
}

function runGate(
  event: Record<string, unknown>,
  env: Record<string, string> = process.env as Record<string, string>,
): { status: number | null; stdout: string; stderr: string } {
  const res = spawnSync("sh", [GATE], { input: JSON.stringify(event), encoding: "utf-8", env });
  return { status: res.status, stdout: res.stdout, stderr: res.stderr };
}

function runHook(
  event: Record<string, unknown>,
  env: Record<string, string> = process.env as Record<string, string>,
  runtime: "bun" | "node" = "node",
): { status: number | null; stdout: string; stderr: string } {
  const res = spawnSync(runtime, [SCRIPT, "hook"], { input: JSON.stringify(event), encoding: "utf-8", env });
  return { status: res.status, stdout: res.stdout, stderr: res.stderr };
}

function runClaudeHook(command: string, cwd: string, env?: Record<string, string>, runtime: "bun" | "node" = "node") {
  return runHook({ tool_input: { command }, cwd }, env, runtime);
}

function runAgyHook(CommandLine: string, cwd: string, env?: Record<string, string>, runtime: "bun" | "node" = "node") {
  return runHook({ hookEventName: "PreToolUse", toolCall: { name: "run_command", args: { CommandLine } }, cwd }, env, runtime);
}

function patchIdOf(diffText: string): string {
  const res = spawnSync("git", ["patch-id", "--verbatim"], { input: diffText, encoding: "utf-8" });
  assert.equal(res.status, 0, res.stderr);
  return res.stdout.trim().split(/\s+/)[0];
}

function withFakeGh(
  root: string, prNumber: number, body: string, diffText: string,
  opts: { head?: string; base?: string; afterDiffHead?: string; requireAllowEscape?: boolean; failDiffWithStdoutEscape?: boolean } = {},
): Record<string, string> {
  const bin = join(root, "bin");
  mkdirSync(bin, { recursive: true });
  const url = `https://github.com/example/other-repo/pull/${prNumber}`;
  const snap = { number: prNumber, body, headRefOid: opts.head ?? LIVE_HEAD, baseRefOid: opts.base ?? LIVE_BASE, url };
  const escMarker = join(bin, "require-allow-escape");
  const failOutMarker = join(bin, "fail-diff-stdout-escape");
  rmSync(join(bin, "diff-read"), { force: true });
  rmSync(escMarker, { force: true });
  rmSync(failOutMarker, { force: true });
  if (opts.requireAllowEscape) writeFileSync(escMarker, "", "utf-8");
  if (opts.failDiffWithStdoutEscape) writeFileSync(failOutMarker, "", "utf-8");
  writeFileSync(join(bin, "pr.json"), JSON.stringify(snap), "utf-8");
  writeFileSync(join(bin, "pr-after.json"), JSON.stringify({ ...snap, headRefOid: opts.afterDiffHead ?? snap.headRefOid }), "utf-8");
  writeFileSync(join(bin, "pr.diff"), diffText, "utf-8");
  const ghPath = join(bin, "gh");
  writeFileSync(ghPath, `#!/bin/sh
if [ "$1" = "pr" ] && [ "$2" = "view" ]; then
  if [ -f "${join(bin, "diff-read")}" ]; then cat "${join(bin, "pr-after.json")}"; else cat "${join(bin, "pr.json")}"; fi
  exit 0
fi
if [ "$1" = "pr" ] && [ "$2" = "diff" ]; then
  [ "$3" = "${url}" ] || exit 1
  if [ -f "${failOutMarker}" ]; then
    printf '\\033]52;c;hi\\007'
    exit 1
  fi
  if [ -f "${escMarker}" ]; then
    case " $* " in
      *" --allow-escape-sequences "*) ;;
      *)
        echo "the diff contains terminal escape sequences; pass --allow-escape-sequences to output it anyway" >&2
        exit 1
        ;;
    esac
  fi
  touch "${join(bin, "diff-read")}"
  cat "${join(bin, "pr.diff")}"
  exit 0
fi
exit 1
`, "utf-8");
  chmodSync(ghPath, 0o755);
  return { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH ?? ""}` };
}

test("gh-stack repos block non-trunk --base on create/edit (including linked worktrees)", () => {
  withTemp((root) => {
    const repo = initRepo(root, "main", true);
    const body = basename(writeValidBody(repo));
    for (const flag of ["--base feature-a", "--base=feature-a", "-B feature-a", "-Bfeature-a"]) {
      const res = runClaudeHook(`gh pr create --draft ${flag} --body-file ${body}`, repo);
      assert.equal(res.status, 2, flag);
      assert.match(res.stderr, /gh stack link/);
    }
    assert.equal(runClaudeHook(`gh pr create --draft --base main --body-file ${body}`, repo).status, 0);
    assert.equal(runClaudeHook("gh pr edit 12 --base feature-a", repo).status, 2);
    assert.equal(runClaudeHook("gh pr edit 12 --base main", repo).status, 0);

    const wt = join(root, "wt");
    git(repo, "worktree", "add", "-b", "feat-a", wt);
    const wtBody = basename(writeValidBody(wt));
    assert.equal(runClaudeHook(`gh pr create --draft --base feat-base --body-file ${wtBody}`, wt).status, 2);
    assert.equal(runClaudeHook(`gh pr create --draft --base main --body-file ${wtBody}`, wt).status, 0);

    const plain = initRepo(join(root, "plain-parent"), "main", false);
    const plainBody = basename(writeValidBody(plain));
    assert.equal(runClaudeHook(`gh pr create --draft --base feature-a --body-file ${plainBody}`, plain).status, 0);
  });
});

test("enforces --draft, --body-file, attribution, private paths, repo template, and CLI check/render", () => {
  withTemp((root) => {
    const body = writeValidBody(root);
    assert.equal(runClaudeHook(`gh pr create --body-file ${basename(body)}`, root).status, 2);
    assert.equal(runClaudeHook(`gh pr new --body-file ${basename(body)}`, root).status, 2);
    assert.equal(runClaudeHook(`gh pr create --draft=false --body-file ${basename(body)}`, root).status, 2);
    assert.equal(runClaudeHook(`gh pr create --draft --body-file ${basename(body)}`, root).status, 0);
    assert.equal(runClaudeHook(`gh pr new -dw -F ${basename(body)}`, root).status, 0);
    assert.equal(runClaudeHook(`gh pr edit 12 --body-file ${basename(body)}`, root).status, 0);
    assert.equal(runClaudeHook("gh pr create --draft --body x", root).status, 2);
    assert.equal(runClaudeHook("gh pr create --draft --fill", root).status, 2);
    assert.equal(runClaudeHook("gh pr create --draft --body-file -", root).status, 2);
    assert.equal(runClaudeHook("gh pr create --draft --body-file missing.md", root).status, 2);
    assert.equal(runClaudeHook('gh pr create --draft --body-file "$D/body.md"', root).status, 2);

    assert.equal(check(readFileSync(TEMPLATE, "utf-8")).length > 0, true);
    assert.equal(check(readFileSync(body, "utf-8")).length, 0);

    for (const bad of ["the user asked for this", "Dana asked for it.", "As requested.", "in this session"]) {
      const p = writeValidBody(root, { summary: bad });
      assert.match(runClaudeHook(`gh pr create --draft --body-file ${basename(p)}`, root).stderr, /requester attribution/);
    }
    for (const ok of ["Pyright says types mismatch.", "Ruff prefers shorter syntax.", "Upstream decided to drop it."]) {
      const p = writeValidBody(root, { summary: ok });
      assert.equal(runClaudeHook(`gh pr create --draft --body-file ${basename(p)}`, root).status, 0, ok);
    }
    const usersPath = `/${"Users"}/alice/repo/out.log`;
    const homePath = `/${"home"}/alice/repo/out.log`;
    for (const leak of [`Log at ${usersPath}`, `\`\`\`\n${homePath}\n\`\`\``, "Draft at .agents/scratch/feat/body.md"]) {
      const p = writeValidBody(root, { evidence: leak });
      assert.match(runClaudeHook(`gh pr create --draft --body-file ${basename(p)}`, root).stderr, /private local path/);
    }

    const slots = join(root, "slots");
    mkdirSync(slots);
    for (const [k, v] of Object.entries({ summary: "\ufeffFixes cache.", evidence: "PASS", reversible: "yes", blast_radius: "local" })) {
      writeFileSync(join(slots, `${k}.md`), `${v}\n`, "utf-8");
    }
    const rendered = render(slots, "Closes ABC-123");
    assert.ok(rendered.body && rendered.errors.length === 0);
    assert.equal(check(rendered.body).length, 0);
    const cliCheck = spawnSync("node", [SCRIPT, "check", "-"], { input: rendered.body, encoding: "utf-8" });
    assert.equal(cliCheck.status, 0, cliCheck.stderr);

    mkdirSync(join(root, ".git"));
    mkdirSync(join(root, ".github"));
    writeFileSync(join(root, ".github", "pull_request_template.md"), "## Custom\n", "utf-8");
    writeFileSync(join(root, "custom.md"), "## Custom\n\nSafe text.\n", "utf-8");
    assert.equal(runClaudeHook("gh pr create --draft --body-file custom.md", root).status, 0);
    writeFileSync(join(root, "custom-bad.md"), "## Custom\n\nXheading asked for it.\n", "utf-8");
    const customBad = runClaudeHook("gh pr create --draft --body-file custom-bad.md", root);
    assert.equal(customBad.status, 2);
    assert.match(customBad.stderr, /requester attribution/);
  });
});

test("quote-aware segment splitter catches wrappers/shells/heredocs and ignores quoted/non-shell text", () => {
  withTemp((root) => {
    const body = basename(writeValidBody(root));
    for (const blocked of [
      "g''h pr create --body x",
      '"g"h pr create --body x',
      "g\\h pr create --body x",
      "gh pr edit 12 \\\n  --body 'x'",
      "bash -c 'gh pr create --body x'",
      "sh -c 'gh pr create --body x'",
      "nu -c '^gh pr create --body x'",
      "fish -c 'true; and gh pr create --body x'",
      "eval 'gh pr create --body x'",
      "sudo -u root gh pr create --body x",
      "env FOO=1 gh pr create --body x",
      "timeout 60 gh pr create --body x",
      "echo 12 | xargs gh pr edit --body x",
      "bash <<'EOF'\ngh pr create --body x\nEOF",
      "out=$(gh pr create --body x)",
      "gh api repos/o/r/pulls -f title=t -f body=b",
      "gh api repos/o/r/pulls/12 -X PATCH -f body=b",
      "gh api repos/o/r/pulls/12 -X PATCH -f base=dev",
    ]) {
      assert.equal(runClaudeHook(blocked, root).status, 2, `should block: ${blocked}`);
    }
    for (const allowed of [
      "echo 'gh pr create --body x'",
      "true # gh pr create --body x",
      "cat > note.md <<'EOF'\nRun `gh pr create --body x` by hand.\nEOF",
      `gh pr create \\\n  --draft \\\n  --body-file ${body}`,
      "gh api repos/o/r/pulls/12 -X PATCH -f state=closed",
      "gh api repos/o/r/pulls/12/comments -f body=ok",
    ]) {
      assert.equal(runClaudeHook(allowed, root).status, 0, `should allow: ${allowed}`);
    }
  });
});

test("landing guard enforces patch-id, --match-head-commit, TOCTOU check, and blocks --admin/--auto/gh stack merge", () => {
  const pid = patchIdOf(SAMPLE_DIFF);
  assert.deepEqual(
    parseVerificationRecord("```text\nVerification record: PASS; head 1111111; base 2222222; patch-id " + "a".repeat(40) + ".\n```\n- Verification record: `PASS+NOTES`; head `ABCDEF1`; base `1234567`; patch-id `" + pid + "`."),
    { verdict: "PASS+NOTES", head: "abcdef1", base: "1234567", patchId: pid },
  );

  for (const runtime of ["bun", "node"] as const) {
    withTemp((root) => {
      const okEnv = withFakeGh(root, 12, `Verification record: PASS+NOTES; head abcdef1; base 1234567; patch-id ${pid}.`, SAMPLE_DIFF);
      assert.equal(runClaudeHook("gh pr ready 12", root, okEnv, runtime).status, 0);
      assert.equal(runClaudeHook(`gh pr merge 12 --squash --match-head-commit ${LIVE_HEAD}`, root, okEnv, runtime).status, 0);
      assert.equal(runClaudeHook("gh pr ready 12 --undo", root, okEnv, runtime).status, 0);
      assert.equal(runClaudeHook("gh pr merge 12 --squash", root, okEnv, runtime).status, 2);
      assert.equal(runClaudeHook(`gh pr merge 12 --squash --match-head-commit ${"a".repeat(40)}`, root, okEnv, runtime).status, 2);
      assert.equal(runClaudeHook(`gh pr merge 12 --admin --match-head-commit ${LIVE_HEAD}`, root, okEnv, runtime).status, 2);
      assert.equal(runClaudeHook(`gh pr merge 12 --auto --match-head-commit ${LIVE_HEAD}`, root, okEnv, runtime).status, 2);
      assert.match(runClaudeHook("gh stack merge 12 --yes", root, okEnv, runtime).stderr, /merge-async/);

      const driftEnv = withFakeGh(root, 12, `Verification record: PASS; head abcdef1; base 1234567; patch-id ${pid}.`, REBASED_DIFF);
      assert.match(runClaudeHook(`gh pr merge 12 --squash --match-head-commit ${LIVE_HEAD}`, root, driftEnv, runtime).stderr, /patch-id drifted/);

      const toctouEnv = withFakeGh(root, 12, `Verification record: PASS; head abcdef1; base 1234567; patch-id ${pid}.`, SAMPLE_DIFF, { afterDiffHead: "a".repeat(40) });
      assert.match(runClaudeHook(`gh pr merge 12 --squash --match-head-commit ${LIVE_HEAD}`, root, toctouEnv, runtime).stderr, /changed during verification/);

      const failEnv = withFakeGh(root, 12, `Verification record: FAIL; head abcdef1; base 1234567; patch-id ${pid}.`, SAMPLE_DIFF);
      assert.match(runClaudeHook("gh pr ready 12", root, failEnv, runtime).stderr, /FAIL verdict/);

      const escapeDiff = SAMPLE_DIFF + `-const N = "\u0085";\n`;
      const escapePid = patchIdOf(escapeDiff);
      const escapeEnv = withFakeGh(
        root, 12,
        `Verification record: PASS; head abcdef1; base 1234567; patch-id ${escapePid}.`,
        escapeDiff,
        { requireAllowEscape: true },
      );
      const escReady = runClaudeHook("gh pr ready 12", root, escapeEnv, runtime);
      assert.equal(escReady.status, 0, escReady.stderr);
      const escMerge = runClaudeHook(`gh pr merge 12 --squash --match-head-commit ${LIVE_HEAD}`, root, escapeEnv, runtime);
      assert.equal(escMerge.status, 0, escMerge.stderr);

      const failOutEnv = withFakeGh(
        root, 12,
        `Verification record: PASS; head abcdef1; base 1234567; patch-id ${escapePid}.`,
        escapeDiff,
        { failDiffWithStdoutEscape: true },
      );
      const failOutRes = runClaudeHook("gh pr ready 12", root, failOutEnv, runtime);
      assert.equal(failOutRes.status, 2);
      assert.match(failOutRes.stderr, /gh pr diff failed/);
      assert.equal(failOutRes.stderr.includes("\u001b"), false, "diff stdout must never leak into hook stderr");
    });
  }
});

test("Antigravity PreToolUse toolCall envelope returns allow/deny JSON with exit 0", () => {
  withTemp((root) => {
    const body = basename(writeValidBody(root));
    const deny = runAgyHook("gh pr create --body x", root);
    assert.equal(deny.status, 0, deny.stderr);
    const denyJson = JSON.parse(deny.stdout);
    assert.equal(denyJson.decision, "deny");
    assert.match(denyJson.reason, /PR body blocked by ship-pr/);

    const allow = runAgyHook(`gh pr create --draft --body-file ${body}`, root);
    assert.equal(allow.status, 0, allow.stderr);
    assert.deepEqual(JSON.parse(allow.stdout), { decision: "allow" });

    const nonGh = runAgyHook("git status", root);
    assert.equal(nonGh.status, 0);
    assert.deepEqual(JSON.parse(nonGh.stdout), { decision: "allow" });

    // Exercise the POSIX sh gate end to end (Claude & Antigravity).
    assert.equal(runGate({ tool_input: { command: "g''h pr create --body bad" }, cwd: root }).status, 2);
    assert.equal(runGate({ tool_input: { command: "bash <<'EOF'\ngh pr create --body bad\nEOF" }, cwd: root }).status, 2);
    assert.equal(runGate({ tool_input: { command: "git status" }, cwd: root }).status, 0);
    const gateAgyDeny = runGate({ hookEventName: "PreToolUse", toolCall: { name: "run_command", args: { CommandLine: "gh pr create --body x" } }, cwd: root });
    assert.equal(gateAgyDeny.status, 0);
    assert.equal(JSON.parse(gateAgyDeny.stdout).decision, "deny");
    const gateAgyNoop = runGate({ hookEventName: "PreToolUse", toolCall: { name: "run_command", args: { CommandLine: "git status" } }, cwd: root });
    assert.equal(gateAgyNoop.status, 0);
    assert.deepEqual(JSON.parse(gateAgyNoop.stdout), { decision: "allow" });

    // Edge cases: unclosed $(( does not hang; --title "--base" is not parsed as --base.
    assert.equal(runClaudeHook("echo $((1 + 2", root).status, 0);
    const stackRepo = initRepo(root, "main", true);
    const stackBody = basename(writeValidBody(stackRepo));
    assert.equal(runClaudeHook(`gh pr create --draft --title "--base" --body-file ${stackBody}`, stackRepo).status, 0);
  });
});

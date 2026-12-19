import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseVerificationRecord, render } from "../pr_body.ts";

const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "pr_body.ts");
const TEMPLATE = resolve(dirname(SCRIPT), "..", "templates", "pr-body.md");

function git(cwd: string, ...args: string[]): string {
  const result = spawnSync("git", args, { cwd, encoding: "utf-8" });
  assert.equal(result.status, 0, `git ${args.join(" ")} failed: ${result.stderr}`);
  return result.stdout.trim();
}

function initRepo(root: string, originHead: string | null = "main", ghStack = false): string {
  const repo = join(root, "repo");
  mkdirSync(repo);
  git(repo, "init", "-b", "main");
  git(repo, "config", "user.email", "test@example.com");
  git(repo, "config", "user.name", "Test");
  writeFileSync(join(repo, "README.md"), "hello\n", "utf-8");
  git(repo, "add", "README.md");
  git(repo, "commit", "-m", "initial");
  if (originHead !== null) {
    const headSha = git(repo, "rev-parse", "HEAD");
    git(repo, "update-ref", `refs/remotes/origin/${originHead}`, headSha);
    git(repo, "symbolic-ref", "refs/remotes/origin/HEAD", `refs/remotes/origin/${originHead}`);
  }
  if (ghStack) writeFileSync(join(repo, ".git", "gh-stack"), "", "utf-8");
  return repo;
}

function renderValidBody(folder: string): string {
  const slots = join(folder, "slots");
  mkdirSync(slots, { recursive: true });
  writeFileSync(join(slots, "summary.md"), "Each save rewrites the whole cache.\n", "utf-8");
  writeFileSync(join(slots, "evidence.md"), "Before: 4 s. After: 0.2 s.\n", "utf-8");
  writeFileSync(join(slots, "reversible.md"), "yes\n", "utf-8");
  writeFileSync(join(slots, "blast_radius.md"), "local\n", "utf-8");
  const { body, errors } = render(slots, null);
  assert.ok(body !== null && errors.length === 0, errors.join("\n"));
  const bodyPath = join(folder, "body.md");
  writeFileSync(bodyPath, body, "utf-8");
  return bodyPath;
}

function runHook(command: string, cwd: string): { status: number | null; stdout: string; stderr: string } {
  const event = { tool_input: { command }, cwd };
  const result = spawnSync("bun", [SCRIPT, "hook"], { input: JSON.stringify(event), encoding: "utf-8" });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function withTemp(run: (root: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), "pr-body-"));
  try {
    run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("allows non-trunk base without gh-stack file", () => {
  withTemp((root) => {
    const repo = initRepo(root, "main", false);
    const body = renderValidBody(repo);
    const res = runHook(`gh pr create --draft --base feature-a --body-file ${basename(body)}`, repo);
    assert.equal(res.status, 0, res.stderr);
  });
});

test("blocks non-trunk base with gh-stack file", () => {
  withTemp((root) => {
    const repo = initRepo(root, "main", true);
    const body = renderValidBody(repo);
    for (const flag of ["--base feature-a", "--base=feature-a", "-B feature-a", "-B=feature-a", "-Bfeature-a"]) {
      const res = runHook(`gh pr create --draft ${flag} --body-file ${basename(body)}`, repo);
      assert.equal(res.status, 2, flag);
      assert.ok(res.stderr.includes("gh stack link"), res.stderr);
      assert.ok(res.stderr.includes("gh stack submit"), res.stderr);
    }
  });
});

test("allows trunk and omitted base with gh-stack file", () => {
  withTemp((root) => {
    const repo = initRepo(root, "main", true);
    const body = renderValidBody(repo);
    for (const args of [
      `--draft --base main --body-file ${basename(body)}`,
      `--draft -B main --body-file ${basename(body)}`,
      `--draft --body-file ${basename(body)}`,
      `--draft -F${basename(body)}`,
      "gh stack link feat-a feat-b",
      "gh stack submit --auto",
    ]) {
      const cmd = args.startsWith("gh ") ? args : `gh pr create ${args}`;
      const res = runHook(cmd, repo);
      assert.equal(res.status, 0, `${cmd}: ${res.stderr}`);
    }
  });
});

test("blocks edit retarget to non-trunk with gh-stack file", () => {
  withTemp((root) => {
    const repo = initRepo(root, "main", true);
    const blocked = runHook("gh pr edit 12 --base feature-a", repo);
    assert.equal(blocked.status, 2);
    assert.ok(blocked.stderr.includes("gh stack link"), blocked.stderr);
    const ok = runHook("gh pr edit 12 --base main", repo);
    assert.equal(ok.status, 0, ok.stderr);
  });
});

test("line continuations are checked as one command", () => {
  withTemp((root) => {
    const repo = initRepo(root, "main", true);
    const body = renderValidBody(repo);
    const retarget = runHook("gh pr edit 12 \\\n  --base feature-a", repo);
    assert.equal(retarget.status, 2, retarget.stderr);
    const inline = runHook("gh pr edit 12 \\\n  --body 'x'", repo);
    assert.equal(inline.status, 2, inline.stderr);
    const valid = runHook(`gh pr create \\\n  --draft \\\n  --base main \\\n  --body-file ${basename(body)}`, repo);
    assert.equal(valid.status, 0, valid.stderr);
  });
});

test("falls back to main and master without origin head", () => {
  withTemp((root) => {
    const repo = initRepo(root, null, true);
    const body = renderValidBody(repo);
    for (const trunk of ["main", "master"]) {
      const res = runHook(`gh pr create --draft --base ${trunk} --body-file ${basename(body)}`, repo);
      assert.equal(res.status, 0, res.stderr);
    }
    const blocked = runHook(`gh pr create --draft --base develop --body-file ${basename(body)}`, repo);
    assert.equal(blocked.status, 2);
  });
});

test("respects custom origin head trunk", () => {
  withTemp((root) => {
    const repo = initRepo(root, "trunk", true);
    const body = renderValidBody(repo);
    const ok = runHook(`gh pr create --draft --base trunk --body-file ${basename(body)}`, repo);
    assert.equal(ok.status, 0, ok.stderr);
    const blocked = runHook(`gh pr create --draft --base main --body-file ${basename(body)}`, repo);
    assert.equal(blocked.status, 2);
  });
});

test("linked worktree reads common dir gh-stack", () => {
  withTemp((root) => {
    const repo = initRepo(root, "main", true);
    const worktree = join(root, "wt");
    git(repo, "worktree", "add", "-b", "feat-a", worktree);
    const body = renderValidBody(worktree);
    const blocked = runHook(`gh pr create --draft --base feat-base --body-file ${basename(body)}`, worktree);
    assert.equal(blocked.status, 2);
    assert.ok(blocked.stderr.includes("gh stack link"), blocked.stderr);
    const ok = runHook(`gh pr create --draft --base main --body-file ${basename(body)}`, worktree);
    assert.equal(ok.status, 0, ok.stderr);
  });
});

function hookOnSummary(root: string, summary: string): { status: number | null; stderr: string } {
  const body = renderValidBody(root);
  writeFileSync(body, readFileSync(body, "utf-8").replace("Each save rewrites the whole cache.", summary), "utf-8");
  return runHook(`gh pr create --draft --body-file ${basename(body)}`, root);
}

test("allows non-requester capitalized verbs", () => {
  withTemp((root) => {
    for (const text of ["Pyright says the return type is wrong.", "Ruff prefers the shorter form.", "Upstream decided to drop Python 3.12."]) {
      const res = hookOnSummary(root, text);
      assert.equal(res.status, 0, `${text}: ${res.stderr}`);
    }
  });
});

test("flags requester attribution", () => {
  withTemp((root) => {
    for (const text of ["the user asked for this", "Dana asked for this.", "As requested, the flag is gone.", "you decided to drop it"]) {
      const res = hookOnSummary(root, text);
      assert.equal(res.status, 2, text);
      assert.ok(res.stderr.includes("requester attribution"), res.stderr);
    }
  });
});

test("a heading counts only after a CommonMark line ending", () => {
  withTemp((root) => {
    for (const [text, blocked] of [["Fine.\n## Heading", true], ["Fine.\r## Heading", true], ["Fine.\x1c## Heading", false], ["Fine.\u2028## Heading", false]] as const) {
      const res = hookOnSummary(root, text);
      assert.equal(res.status, blocked ? 2 : 0, `${JSON.stringify(text)}: ${res.stderr}`);
    }
  });
});

test("a repo template drops heading errors but keeps attribution that quotes the word heading", () => {
  withTemp((root) => {
    mkdirSync(join(root, ".git"));
    mkdirSync(join(root, ".github"));
    writeFileSync(join(root, ".github", "pull_request_template.md"), "## Notes\n", "utf-8");
    writeFileSync(join(root, "body.md"), "## Notes\n\nXheading asked for it.\n", "utf-8");
    const res = runHook("gh pr create --body-file body.md", root);
    assert.equal(res.status, 2, res.stderr);
    assert.ok(res.stderr.includes("requester attribution"), res.stderr);
    assert.ok(!res.stderr.includes("heading '## Notes'"), res.stderr);
  });
});

test("hook blocks a body with an empty slot", () => {
  withTemp((root) => {
    const unrendered = readFileSync(TEMPLATE, "utf-8").replace("{summary}", "");
    writeFileSync(join(root, "unrendered.md"), unrendered, "utf-8");
    const res = runHook("gh pr create --body-file unrendered.md", root);
    assert.equal(res.status, 2, res.stderr);
    assert.ok(res.stderr.includes("PR body blocked by ship-pr"), res.stderr);
  });
});

test("hook and check block the raw template and a body with one placeholder left", () => {
  withTemp((root) => {
    const oneLeft = readFileSync(renderValidBody(root), "utf-8").replace("Before: 4 s. After: 0.2 s.", "{evidence}");
    writeFileSync(join(root, "one-left.md"), oneLeft, "utf-8");
    for (const [file, slot] of [[TEMPLATE, "summary"], [join(root, "one-left.md"), "evidence"]]) {
      const res = runHook(`gh pr create --body-file ${file}`, root);
      assert.equal(res.status, 2, `${file}: ${res.stderr}`);
      const checked = spawnSync("node", [SCRIPT, "check", file], { encoding: "utf-8" });
      assert.notEqual(checked.status, 0, `${file}: ${checked.stdout}`);
      assert.ok(checked.stderr.includes(`{${slot}}`), checked.stderr);
    }
  });
});

test("a filled slot may name another slot's placeholder in its text", () => {
  withTemp((root) => {
    const res = hookOnSummary(root, "The check now rejects a body that still holds `{evidence}`.");
    assert.equal(res.status, 0, res.stderr);
  });
});

test("hook blocks --body-file -", () => {
  withTemp((root) => {
    const res = runHook("gh pr create --body-file -", root);
    assert.equal(res.status, 2, res.stderr);
    assert.ok(res.stderr.includes("reads stdin"), res.stderr);
  });
});

test("hook blocks a missing body file", () => {
  withTemp((root) => {
    const res = runHook("gh pr create --body-file nope.md", root);
    assert.equal(res.status, 2, res.stderr);
    assert.ok(res.stderr.includes("does not exist yet"), res.stderr);
  });
});

test("node fallback: check a rendered file", () => {
  withTemp((root) => {
    const body = renderValidBody(root);
    const result = spawnSync("node", [SCRIPT, "check", body], { encoding: "utf-8" });
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.stdout.includes("pr_body: ok"), result.stdout);
  });
});

test("render accepts Closes, Fixes, and Part of links, and the hook passes each", () => {
  withTemp((root) => {
    const slots = join(root, "slots");
    renderValidBody(root);
    for (const link of ["Closes", "Fixes", "Part of"].map((word) => `${word} ABC-123`)) {
      const { body, errors } = render(slots, link);
      assert.ok(body !== null && errors.length === 0, errors.join("\n"));
      assert.ok(body.endsWith(`\n\n${link}\n`));
      writeFileSync(join(root, "linked.md"), body, "utf-8");
      const res = runHook("gh pr create --draft --body-file linked.md", root);
      assert.equal(res.status, 0, res.stderr);
    }
    assert.ok(render(slots, "Resolves ABC-123").errors.length > 0);
  });
});

const LIVE_HEAD = "d".repeat(40);
const LIVE_BASE = "b".repeat(40);

function withFakeGh(
  root: string,
  prNumber: number,
  body: string,
  diffText: string,
  opts: { head?: string; base?: string; afterDiffHead?: string } = {},
): Record<string, string> {
  const bin = join(root, "bin");
  mkdirSync(bin, { recursive: true });
  const url = `https://github.com/example/other-repo/pull/${prNumber}`;
  const snapshot = { number: prNumber, body, headRefOid: opts.head ?? LIVE_HEAD, baseRefOid: opts.base ?? LIVE_BASE, url };
  rmSync(join(bin, "diff-read"), { force: true });
  writeFileSync(
    join(bin, "pr.json"),
    JSON.stringify(snapshot),
    "utf-8",
  );
  writeFileSync(join(bin, "pr.diff"), diffText, "utf-8");
  const afterDiff = { ...snapshot, headRefOid: opts.afterDiffHead ?? snapshot.headRefOid };
  writeFileSync(join(bin, "pr-after-diff.json"), JSON.stringify(afterDiff), "utf-8");
  const ghPath = join(bin, "gh");
  writeFileSync(
    ghPath,
    `#!/bin/sh
if [ "$1" = "pr" ] && [ "$2" = "view" ]; then
  if [ -f "${join(bin, "diff-read")}" ]; then
    cat "${join(bin, "pr-after-diff.json")}"
  else
    cat "${join(bin, "pr.json")}"
  fi
  exit 0
fi
if [ "$1" = "pr" ] && [ "$2" = "diff" ]; then
  [ "$3" = "${url}" ] || { echo "wrong repository/PR for diff" >&2; exit 1; }
  touch "${join(bin, "diff-read")}"
  cat "${join(bin, "pr.diff")}"
  exit 0
fi
echo "unexpected gh call: $*" >&2
exit 1
`,
    "utf-8",
  );
  chmodSync(ghPath, 0o755);
  return { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH ?? ""}` };
}

function patchIdOf(diffText: string): string {
  const res = spawnSync("git", ["patch-id", "--verbatim"], { input: diffText, encoding: "utf-8" });
  assert.equal(res.status, 0, res.stderr);
  return res.stdout.trim().split(/\s+/)[0];
}

function runHookWithEnv(
  command: string,
  cwd: string,
  env: Record<string, string>,
  runtime?: "bun" | "node",
): { status: number | null; stdout: string; stderr: string } {
  const event = { tool_input: { command }, cwd };
  const gate = resolve(dirname(SCRIPT), "../../..", "hooks", "pr-body-gate.sh");
  // Use the shipped gate by default; the explicit runtimes cover the TS fallback.
  const result = spawnSync(runtime ?? "sh", runtime ? [SCRIPT, "hook"] : [gate], {
    input: JSON.stringify(event),
    encoding: "utf-8",
    env,
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

const SAMPLE_DIFF = [
  "diff --git a/a.txt b/a.txt",
  "index 1111111..2222222 100644",
  "--- a/a.txt",
  "+++ b/a.txt",
  "@@ -1 +1 @@",
  "-old",
  "+new",
  "",
].join("\n");

const REBASED_DIFF = [
  "diff --git a/a.txt b/a.txt",
  "index 1111111..3333333 100644",
  "--- a/a.txt",
  "+++ b/a.txt",
  "@@ -1 +1 @@",
  "-old",
  "+rebased",
  "",
].join("\n");

test("parseVerificationRecord parses verdicts outside code fences and picks the last one", () => {
  const pid1 = "a".repeat(40);
  const pid2 = "b".repeat(40);
  const body = [
    "```text",
    `Verification record: PASS; head 1111111; base 2222222; patch-id ${pid1}.`,
    "```",
    `- Verification record: FAIL; head 3333333; base 4444444; patch-id ${pid1}.`,
    `- Verification record: \`PASS+NOTES\`; head \`ABCDEF1\`; base \`1234567\`; patch-id \`${pid2}\`.`,
  ].join("\n");
  assert.deepEqual(parseVerificationRecord(body), {
    verdict: "PASS+NOTES",
    head: "abcdef1",
    base: "1234567",
    patchId: pid2,
  });
  assert.equal(parseVerificationRecord("no record here"), null);
  assert.equal(parseVerificationRecord([
    "~~~~markdown",
    "```text",
    `Verification record: PASS; head 1111111; base 2222222; patch-id ${pid1}.`,
    "```",
    "~~~",
    `Verification record: PASS; head 1111111; base 2222222; patch-id ${pid1}.`,
    "~~~~",
  ].join("\n")), null);
});

test("landing hook blocks --admin, missing record, FAIL verdict, and drifted patch-id", () => {
  withTemp((root) => {
    const pid = patchIdOf(SAMPLE_DIFF);
    const noRecordEnv = withFakeGh(root, 12, "## Evidence\nNo verdict yet.", SAMPLE_DIFF);
    assert.equal(runHookWithEnv("gh pr ready 12", root, noRecordEnv).status, 2);
    assert.equal(runHookWithEnv("gh pr merge 12 --squash", root, noRecordEnv).status, 2);
    assert.equal(runHookWithEnv("gh pr ready 12 --undo", root, noRecordEnv).status, 0);

    const adminRes = runHookWithEnv("gh pr merge 12 --admin --squash", root, noRecordEnv);
    assert.equal(adminRes.status, 2);
    assert.ok(adminRes.stderr.includes("--admin"), adminRes.stderr);

    const failEnv = withFakeGh(
      root,
      12,
      `Verification record: FAIL; head abcdef1; base 1234567; patch-id ${pid}.`,
      SAMPLE_DIFF,
    );
    const failRes = runHookWithEnv("gh pr ready 12", root, failEnv);
    assert.equal(failRes.status, 2);
    assert.ok(failRes.stderr.includes("FAIL"), failRes.stderr);

    const driftedEnv = withFakeGh(
      root,
      12,
      `Verification record: PASS; head abcdef1; base 1234567; patch-id ${pid}.`,
      REBASED_DIFF,
    );
    const driftedPid = patchIdOf(REBASED_DIFF);
    const driftRes = runHookWithEnv(`gh pr merge 12 --squash --match-head-commit ${LIVE_HEAD}`, root, driftedEnv);
    assert.equal(driftRes.status, 2);
    assert.ok(driftRes.stderr.includes(pid), driftRes.stderr);
    assert.ok(driftRes.stderr.includes(driftedPid), driftRes.stderr);
  });
});

test("landing hook allows PASS and PASS+NOTES when live patch-id matches under bun and node", () => {
  const pid = patchIdOf(SAMPLE_DIFF);
  for (const runtime of ["bun", "node"] as const) {
    withTemp((root) => {
      const okEnv = withFakeGh(
        root,
        12,
        `Verification record: PASS+NOTES; head abcdef1; base 1234567; patch-id ${pid}.`,
        SAMPLE_DIFF,
      );
      const readyRes = runHookWithEnv("gh pr ready 12", root, okEnv, runtime);
      assert.equal(readyRes.status, 0, readyRes.stderr);
      const mergeRes = runHookWithEnv(`gh pr merge 12 --squash --match-head-commit ${LIVE_HEAD}`, root, okEnv, runtime);
      assert.equal(mergeRes.status, 0, mergeRes.stderr);
      const driftedEnv = withFakeGh(
        root,
        12,
        `Verification record: PASS; head abcdef1; base 1234567; patch-id ${pid}.`,
        REBASED_DIFF,
      );
      const driftRes = runHookWithEnv(`gh pr merge 12 --squash --match-head-commit=${LIVE_HEAD}`, root, driftedEnv, runtime);
      assert.equal(driftRes.status, 2, driftRes.stderr);
    });
  }
});

test("landing hook requires a checked head, rejects deferred and unpinned stack merges", () => {
  withTemp((root) => {
    const pid = patchIdOf(SAMPLE_DIFF);
    const env = withFakeGh(root, 12, `Verification record: PASS; head abcdef1; base 1234567; patch-id ${pid}.`, SAMPLE_DIFF);
    for (const [cmd, reason] of [
      ["gh pr merge 12 --squash", "full current head SHA"],
      [`gh pr merge 12 --squash --match-head-commit ${"a".repeat(40)}`, "currently checked head"],
      [`gh pr merge 12 --auto --match-head-commit ${LIVE_HEAD}`, "eventual merge"],
      ["gh stack merge 12 --yes --squash", "merge-async"],
    ]) {
      const result = runHookWithEnv(cmd, root, env);
      assert.equal(result.status, 2, result.stderr);
      assert.ok(result.stderr.includes(reason), result.stderr);
    }
  });
});

test("landing hook rejects a head that changes during the diff read", () => {
  withTemp((root) => {
    const pid = patchIdOf(SAMPLE_DIFF);
    const env = withFakeGh(
      root, 12, `Verification record: PASS; head abcdef1; base 1234567; patch-id ${pid}.`, SAMPLE_DIFF,
      { afterDiffHead: "a".repeat(40) },
    );
    const result = runHookWithEnv(`gh pr merge 12 --squash --match-head-commit ${LIVE_HEAD}`, root, env);
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, /changed during verification/);
  });
});

test("a two-PR stack can retain a verdict after an unchanged rebase, but not after an edit", () => {
  withTemp((root) => {
    const repo = initRepo(root);
    git(repo, "switch", "-c", "bottom");
    writeFileSync(join(repo, "bottom.txt"), "bottom\n");
    git(repo, "add", ".");
    git(repo, "commit", "-m", "bottom");
    const oldBase = git(repo, "rev-parse", "HEAD");
    git(repo, "switch", "-c", "top");
    writeFileSync(join(repo, "top.txt"), "reviewed\n");
    git(repo, "add", ".");
    git(repo, "commit", "-m", "top");
    const reviewedHead = git(repo, "rev-parse", "HEAD");
    const originalDiff = git(repo, "diff", `${oldBase}...${reviewedHead}`);
    const body = `Verification record: PASS; head ${reviewedHead}; base ${oldBase}; patch-id ${patchIdOf(originalDiff + "\n")}.`;

    git(repo, "switch", "bottom");
    writeFileSync(join(repo, "bottom.txt"), "bottom change\n");
    git(repo, "commit", "-am", "bottom change");
    const newBase = git(repo, "rev-parse", "HEAD");
    git(repo, "rebase", "bottom", "top");
    const rebasedHead = git(repo, "rev-parse", "HEAD");
    assert.notEqual(rebasedHead, reviewedHead);

    const rebasedDiff = git(repo, "diff", `${newBase}...${rebasedHead}`) + "\n";
    const rebasedEnv = withFakeGh(root, 12, body, rebasedDiff, { head: rebasedHead, base: newBase });
    const stale = runHookWithEnv(`gh pr merge 12 --squash --match-head-commit ${reviewedHead}`, repo, rebasedEnv);
    assert.equal(stale.status, 2);
    assert.match(stale.stderr, /currently checked head/);
    const good = runHookWithEnv(`gh pr merge 12 --squash --match-head-commit=${rebasedHead}`, repo, rebasedEnv);
    assert.equal(good.status, 0, good.stderr);

    writeFileSync(join(repo, "top.txt"), "not reviewed\n");
    git(repo, "commit", "-am", "edit after review");
    const changedHead = git(repo, "rev-parse", "HEAD");
    const changedDiff = git(repo, "diff", `${newBase}...${changedHead}`) + "\n";
    const changedEnv = withFakeGh(root, 12, body, changedDiff, { head: changedHead, base: newBase });
    const rejected = runHookWithEnv(`gh pr merge 12 --squash --match-head-commit ${changedHead}`, repo, changedEnv);
    assert.equal(rejected.status, 2);
    assert.match(rejected.stderr, /patch-id drifted/);
  });
});

test("gh pr create and gh pr new require --draft or -d, while gh pr edit does not", () => {
  withTemp((root) => {
    const body = basename(renderValidBody(root));
    for (const blocked of [
      `gh pr create --body-file ${body}`,
      `gh pr new --body-file ${body}`,
      `gh pr create --draft=false --body-file ${body}`,
      `gh pr create -t -d --body-file ${body}`,
    ]) {
      const res = runHook(blocked, root);
      assert.equal(res.status, 2, `${blocked}: ${res.stderr}`);
      assert.match(res.stderr, /Pass --draft/);
    }
    for (const allowed of [
      `gh pr create --draft --body-file ${body}`,
      `gh pr create -d --body-file ${body}`,
      `gh pr new -dw -F ${body}`,
      `gh pr edit 12 --body-file ${body}`,
    ]) {
      const res = runHook(allowed, root);
      assert.equal(res.status, 0, `${allowed}: ${res.stderr}`);
    }
  });
});

test("expands simple VAR=path assignments for --body-file across commands and shells", () => {
  withTemp((root) => {
    const sub = join(root, "scratch", "pr");
    mkdirSync(sub, { recursive: true });
    renderValidBody(sub);
    const gateEnv = process.env as Record<string, string>;
    for (const cmd of [
      'D=scratch/pr && gh pr create --draft --body-file "$D/body.md"',
      'D=scratch && P="$D/pr" && gh pr create --draft --body-file "${P}/body.md"',
      'export D=scratch/pr; gh pr edit 12 --body-file "$D/body.md"',
      'D=scratch/pr bash -c \'gh pr create --draft --body-file "$D/body.md"\'',
    ]) {
      const res = runHookWithEnv(cmd, root, gateEnv);
      assert.equal(res.status, 0, `${cmd}: ${res.stderr}`);
    }
    const prefixOnly = runHookWithEnv('D=scratch/pr gh pr create --draft --body-file "$D/body.md"', root, gateEnv);
    assert.equal(prefixOnly.status, 2);
  });
});

test("honors POSIX quoting, escapes, export scope, unset, env, subshells, eval, and heredocs", () => {
  withTemp((root) => {
    const goodDir = join(root, "good");
    mkdirSync(goodDir, { recursive: true });
    renderValidBody(goodDir);
    const mixedDir = join(root, "$Agood");
    mkdirSync(mixedDir, { recursive: true });
    renderValidBody(mixedDir);
    const gateEnv = process.env as Record<string, string>;

    for (const blocked of [
      "D=good && gh pr create --draft --body-file '$D/body.md'",
      "D=good && gh pr create --draft --body-file='$D/body.md'",
      'D=good && gh pr create --draft --body-file "\\$D/body.md"',
      "D=good && gh pr create --draft --body-file \\$D/body.md",
      'D=good && bash -c \'gh pr create --draft --body-file "$D/body.md"\'',
      'export D=good && export -n D && bash -c \'gh pr create --draft --body-file "$D/body.md"\'',
      'declare -x D=good && declare +x D && bash -c \'gh pr create --draft --body-file "$D/body.md"\'',
      'export D=good && env -u D bash -c \'gh pr create --draft --body-file "$D/body.md"\'',
      'export D=good && env -uD bash -c \'gh pr create --draft --body-file "$D/body.md"\'',
      'export D=good && env --unset=D bash -c \'gh pr create --draft --body-file "$D/body.md"\'',
      'export D=good && env -i PATH="$PATH" bash -c \'gh pr create --draft --body-file "$D/body.md"\'',
      'D=good && unset D && gh pr create --draft --body-file "$D/body.md"',
      'export D=good && unset D && bash -c \'gh pr create --draft --body-file "$D/body.md"\'',
      '( D=good ) && gh pr create --draft --body-file "$D/body.md"',
      '( case x in a) D=good ;; esac ) && gh pr create --draft --body-file "$D/body.md"',
      'D=good && D=$(printf bad) && gh pr create --draft --body-file "$D/body.md"',
      "D=good && bash <<'EOF'\ngh pr create --draft --body-file \"$D/body.md\"\nEOF",
    ]) {
      const res = runHookWithEnv(blocked, root, gateEnv);
      assert.equal(res.status, 2, `expected block for ${blocked}`);
    }

    for (const allowed of [
      "A=wrong && B=good && gh pr create --draft --body-file '$A'\"$B\"/body.md",
      'export D=good && bash -c \'gh pr create --draft --body-file "$D/body.md"\'',
      'D=good && export D && bash -c \'gh pr create --draft --body-file "$D/body.md"\'',
      'declare -x D=good && bash -c \'gh pr create --draft --body-file "$D/body.md"\'',
      'env D=good bash -c \'gh pr create --draft --body-file "$D/body.md"\'',
      'export D=good && export -n D && gh pr create --draft --body-file "$D/body.md"',
      'export D=good && env -u D gh pr create --draft --body-file "$D/body.md"',
      'D=good && unset -f D && gh pr create --draft --body-file "$D/body.md"',
      'D=missing && bash -c \'D=good && gh pr create --draft --body-file "$D/body.md"\'',
      'export D=missing && bash -c \'D=good && gh pr create --draft --body-file "$D/body.md"\'',
      'D=good && bash -c "gh pr create --draft --body-file \\"$D/body.md\\""',
      'D=missing && bash -c "D=good && gh pr create --draft --body-file \\"\\$D/body.md\\""',
      'D=good && eval \'gh pr create --draft --body-file "$D/body.md"\'',
      'eval \'D=good\' && gh pr create --draft --body-file "$D/body.md"',
      'D=good && ( unset D ) && gh pr create --draft --body-file "$D/body.md"',
      'D=good && ( gh pr create --draft --body-file "$D/body.md" )',
      'export D=good && bash <<\'EOF\'\ngh pr create --draft --body-file "$D/body.md"\nEOF',
      'D=good && bash <<EOF\ngh pr create --draft --body-file "$D/body.md"\nEOF',
      'D=missing && bash <<EOF\nD=good\ngh pr create --draft --body-file "\\$D/body.md"\nEOF',
    ]) {
      const res = runHookWithEnv(allowed, root, gateEnv);
      assert.equal(res.status, 0, `${allowed}: ${res.stderr}`);
    }

    // Even when a literal ./$D/body.md file exists, only quoted/escaped $D may reach it;
    // an unexported outer D in child bash -c still expands unset $D to "" -> /body.md.
    const literalDollarDir = join(root, "$D");
    mkdirSync(literalDollarDir, { recursive: true });
    renderValidBody(literalDollarDir);
    assert.equal(
      runHookWithEnv("D=missing && gh pr create --draft --body-file '$D/body.md'", root, gateEnv).status,
      0,
    );
    assert.equal(
      runHookWithEnv('D=missing && gh pr create --draft --body-file "\\$D/body.md"', root, gateEnv).status,
      0,
    );
    assert.equal(
      runHookWithEnv('D=good && bash -c \'gh pr create --draft --body-file "$D/body.md"\'', root, gateEnv).status,
      2,
    );
  });
});

test("isolates pipeline stages, background lists, shell functions, and variable-mutating builtins", () => {
  withTemp((root) => {
    const goodDir = join(root, "good");
    mkdirSync(goodDir, { recursive: true });
    renderValidBody(goodDir);
    const gateEnv = process.env as Record<string, string>;

    for (const blocked of [
      'D=good | gh pr create --draft --body-file "$D/body.md"',
      'D=good |& gh pr create --draft --body-file "$D/body.md"',
      '{ D=good; } | { cat >/dev/null; gh pr create --draft --body-file "$D/body.md"; }',
      'if true; then D=good; fi | gh pr create --draft --body-file "$D/body.md"',
      'D=missing; D=good | true; gh pr create --draft --body-file "$D/body.md"',
      'D=good && true & wait; gh pr create --draft --body-file "$D/body.md"',
      'f() { D=good; }; gh pr create --draft --body-file "$D/body.md"',
      'function f { D=good; }; gh pr create --draft --body-file "$D/body.md"',
      'function f() { D=good; }; gh pr create --draft --body-file "$D/body.md"',
      'f() { gh pr create --body x; }',
      'D=good; f() { gh pr create --draft --body-file "$D/body.md"; }; D=missing; f',
      'D=good; f() { D=missing; }; f; gh pr create --draft --body-file "$D/body.md"',
      'D=good; f() { declare -g D=missing; }; f; gh pr create --draft --body-file "$D/body.md"',
      'D=good; read -r D <<< missing; gh pr create --draft --body-file "$D/body.md"',
      'D=good; read -ra D <<< missing; gh pr create --draft --body-file "$D/body.md"',
      'REPLY=good; read -r <<< missing; gh pr create --draft --body-file "$REPLY/body.md"',
      'D=good; printf -v D missing; gh pr create --draft --body-file "$D/body.md"',
      'D=good; builtin printf -v D missing; gh pr create --draft --body-file "$D/body.md"',
      'D=good; command unset D; gh pr create --draft --body-file "$D/body.md"',
      'D=good; mapfile -t D <<< missing; gh pr create --draft --body-file "$D/body.md"',
      'D=good; readarray -n 1 -t D <<< missing; gh pr create --draft --body-file "$D/body.md"',
      'MAPFILE=good; mapfile -t <<< missing; gh pr create --draft --body-file "$MAPFILE/body.md"',
      'D=good; OPTIND=1; getopts "a:" D -a missing; gh pr create --draft --body-file "$D/body.md"',
      'D=good; (( D = 0 )); gh pr create --draft --body-file "$D/body.md"',
      'D=good; echo $(( D = 0 )); gh pr create --draft --body-file "$D/body.md"',
      'D=good; let "D = 0"; gh pr create --draft --body-file "$D/body.md"',
      'D=good; D=(missing); gh pr create --draft --body-file "$D/body.md"',
      'D=good; . ./setup.sh; gh pr create --draft --body-file "$D/body.md"',
      'D=good; source ./setup.sh; gh pr create --draft --body-file "$D/body.md"',
      'source ./setup.sh; gh pr create --draft --body-file "$D/body.md"',
      'coproc { D=good; }; gh pr create --draft --body-file "$D/body.md"',
      'for D in {good,missing}; do gh pr create --draft --body-file "$D/body.md"; done',
      'for D in g*; do gh pr create --draft --body-file "$D/body.md"; done',
      'D=good; declare -n R=D; R=missing; gh pr create --draft --body-file "$D/body.md"',
    ]) {
      const res = runHookWithEnv(blocked, root, gateEnv);
      assert.equal(res.status, 2, `expected block for ${blocked}`);
    }

    for (const allowed of [
      '{ D=good; gh pr create --draft --body-file "$D/body.md"; } | cat',
      'D=good; true & wait; gh pr create --draft --body-file "$D/body.md"',
      'D=good; f() { D=missing; }; gh pr create --draft --body-file "$D/body.md"',
      'D=good; f() { local D=missing; }; f; gh pr create --draft --body-file "$D/body.md"',
      'D=good; f() { declare D=missing; }; f; gh pr create --draft --body-file "$D/body.md"',
      'D=good; f() { ( D=missing ); }; f; gh pr create --draft --body-file "$D/body.md"',
      'set -a; D=good; bash -c \'gh pr create --draft --body-file "$D/body.md"\'',
      'source ./setup.sh; D=good; gh pr create --draft --body-file "$D/body.md"',
    ]) {
      const res = runHookWithEnv(allowed, root, gateEnv);
      assert.equal(res.status, 0, `${allowed}: ${res.stderr}`);
    }
  });
});

test("normalizes UTF-8 BOM and Unicode line separators in slots and rendered bodies", () => {
  withTemp((root) => {
    const slots = join(root, "slots");
    mkdirSync(slots, { recursive: true });
    writeFileSync(join(slots, "summary.md"), "\ufeffCache writes\u2028stay atomic\u2029on crash.\n", "utf-8");
    writeFileSync(join(slots, "evidence.md"), "\ufeffBefore: 4 s.\u2028After: 0.2 s.\n", "utf-8");
    writeFileSync(join(slots, "reversible.md"), "\ufeffyes\n", "utf-8");
    writeFileSync(join(slots, "blast_radius.md"), "local\n", "utf-8");
    const { body, errors } = render(slots, null);
    assert.ok(body !== null && errors.length === 0, errors.join("\n"));
    assert.ok(!/[\ufeff\u2028\u2029]/.test(body));
    const bomBody = join(root, "bom-body.md");
    writeFileSync(bomBody, `\ufeff${body}`, "utf-8");
    const checked = spawnSync("node", [SCRIPT, "check", bomBody], { encoding: "utf-8" });
    assert.equal(checked.status, 0, checked.stderr);
    const hooked = runHook(`gh pr create --draft --body-file ${basename(bomBody)}`, root);
    assert.equal(hooked.status, 0, hooked.stderr);
  });
});

test("rejects private home and scratch paths in prose and fenced code blocks", () => {
  withTemp((root) => {
    const usersRoot = `/${"Users"}/alice`;
    const homeRoot = `/${"home"}/alice`;
    for (const leaked of [
      `Verified in ${usersRoot}/code/repo/out.log.`,
      `Verified in ${homeRoot}/repo/out.log.`,
      "Saved draft at .agents/scratch/feat-a/body.md.",
      `\`\`\`text\nPASS ${usersRoot}/code/repo\n\`\`\``,
      "```text\nlog: .agents/scratch/feat-a/run.log\n```",
    ]) {
      const slots = join(root, "bad-slots");
      mkdirSync(slots, { recursive: true });
      writeFileSync(join(slots, "summary.md"), "Updates parser.\n", "utf-8");
      writeFileSync(join(slots, "evidence.md"), `${leaked}\n`, "utf-8");
      writeFileSync(join(slots, "reversible.md"), "yes\n", "utf-8");
      writeFileSync(join(slots, "blast_radius.md"), "local\n", "utf-8");
      const rendered = render(slots, null);
      assert.equal(rendered.body, null, leaked);
      assert.ok(rendered.errors.some((e) => e.includes("private local path")), rendered.errors.join("\n"));

      const res = hookOnSummary(root, leaked);
      assert.equal(res.status, 2, leaked);
      assert.match(res.stderr, /private local path/);
    }
  });
});

test("supports Antigravity PreToolUse toolCall envelope through pr-body-gate.sh", () => {
  withTemp((root) => {
    const gate = resolve(dirname(SCRIPT), "../../..", "hooks", "pr-body-gate.sh");
    const runAgy = (command: string, env: Record<string, string> = process.env as Record<string, string>) =>
      spawnSync("sh", [gate], {
        input: JSON.stringify({
          conversationId: "conv-1",
          workspacePaths: [root],
          cwd: root,
          hookEventName: "PreToolUse",
          toolCall: { id: "toolu_01", name: "run_command", args: { CommandLine: command } },
        }),
        encoding: "utf-8",
        env,
      });

    // Non-gh call exits 0 with protojson allow without starting Bun/Node.
    const fast = runAgy("git status --short", { PATH: "/usr/bin:/bin" });
    assert.equal(fast.status, 0, fast.stderr);
    assert.deepEqual(JSON.parse(fast.stdout), { decision: "allow" });

    // Bad gh pr create denies with exit 0 + protojson deny.
    const blocked = runAgy("gh pr create --title t --body bad");
    assert.equal(blocked.status, 0, blocked.stderr);
    const blockedJson = JSON.parse(blocked.stdout);
    assert.equal(blockedJson.decision, "deny");
    assert.match(blockedJson.reason, /PR body blocked by ship-pr/);

    // Valid draft gh pr create with rendered body allows with exit 0 + protojson allow.
    const slots = join(root, "slots");
    mkdirSync(slots, { recursive: true });
    writeFileSync(join(slots, "summary.md"), "Adds native Antigravity PreToolUse hook.\n", "utf-8");
    writeFileSync(join(slots, "evidence.md"), "Unit tests pass.\n", "utf-8");
    writeFileSync(join(slots, "reversible.md"), "yes\n", "utf-8");
    writeFileSync(join(slots, "blast_radius.md"), "hooks only\n", "utf-8");
    const rendered = render(slots, null);
    assert.ok(rendered.body !== null, rendered.errors.join("\n"));
    writeFileSync(join(root, "good.md"), rendered.body, "utf-8");
    const allowed = runAgy("gh pr create --draft --title t --body-file good.md");
    assert.equal(allowed.status, 0, allowed.stderr);
    assert.deepEqual(JSON.parse(allowed.stdout), { decision: "allow" });
  });
});

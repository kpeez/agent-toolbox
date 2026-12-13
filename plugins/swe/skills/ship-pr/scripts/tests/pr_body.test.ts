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
    const valid = runHook(`gh pr create \\\n  --base main \\\n  --body-file ${basename(body)}`, repo);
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
  return runHook(`gh pr create --body-file ${basename(body)}`, root);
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
      const res = runHook("gh pr create --body-file linked.md", root);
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
  const rest = (pr: typeof snapshot) => JSON.stringify({
    number: pr.number, body: pr.body, head: { sha: pr.headRefOid }, base: { sha: pr.baseRefOid }, html_url: pr.url,
  });
  writeFileSync(join(bin, "rest.json"), rest(snapshot), "utf-8");
  writeFileSync(join(bin, "rest-after-diff.json"), rest(afterDiff), "utf-8");
  rmSync(join(bin, "calls.log"), { force: true });
  const ghPath = join(bin, "gh");
  writeFileSync(
    ghPath,
    `#!/bin/sh
echo "$*" >> "${join(bin, "calls.log")}"
if [ "$1" = "api" ]; then
  shift
  diff=
  endpoint=
  while [ $# -gt 0 ]; do
    case $1 in
      --hostname) shift ;;
      -H) shift; [ "$1" = "Accept: application/vnd.github.diff" ] && diff=1 ;;
      *) endpoint=$1 ;;
    esac
    shift
  done
  case $endpoint in
    repos/example/other-repo/pulls/${prNumber}|/repos/example/other-repo/pulls/${prNumber}|"repos/{owner}/{repo}/pulls/${prNumber}") ;;
    *) echo "wrong endpoint: $endpoint" >&2; exit 1 ;;
  esac
  if [ -n "$diff" ]; then
    touch "${join(bin, "diff-read")}"
    cat "${join(bin, "pr.diff")}"
  elif [ -f "${join(bin, "diff-read")}" ]; then
    cat "${join(bin, "rest-after-diff.json")}"
  else
    cat "${join(bin, "rest.json")}"
  fi
  exit 0
fi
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
      ["gh stack merge 12 --yes --squash", "reviewed head SHAs"],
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

const REST_PULL = "repos/example/other-repo/pulls/12";

test("landing hook checks the gh api merge route like gh pr merge", () => {
  for (const runtime of [undefined, "bun", "node"] as const) {
    withTemp((root) => {
      const pid = patchIdOf(SAMPLE_DIFF);
      const record = `Verification record: PASS; head abcdef1; base 1234567; patch-id ${pid}.`;
      const okEnv = withFakeGh(root, 12, record, SAMPLE_DIFF);
      for (const cmd of [
        `gh api -X PUT ${REST_PULL}/merge -f sha=${LIVE_HEAD} -f merge_method=squash`,
        `gh api --method=PUT /${REST_PULL}/merge -F sha=${LIVE_HEAD}`,
        `gh api -X PUT "repos/{owner}/{repo}/pulls/12/merge" -f sha=${LIVE_HEAD}`,
      ]) {
        const res = runHookWithEnv(cmd, root, okEnv, runtime);
        assert.equal(res.status, 0, `${cmd}: ${res.stderr}`);
      }
      const driftEnv = withFakeGh(root, 12, record, REBASED_DIFF);
      const drift = runHookWithEnv(`gh api -X PUT ${REST_PULL}/merge -f sha=${LIVE_HEAD}`, root, driftEnv, runtime);
      assert.equal(drift.status, 2, drift.stderr);
      assert.match(drift.stderr, /patch-id drifted/);
      assert.ok(drift.stderr.includes(pid) && drift.stderr.includes(patchIdOf(REBASED_DIFF)), drift.stderr);
    });
  }
  withTemp((root) => {
    const pid = patchIdOf(SAMPLE_DIFF);
    const env = withFakeGh(root, 12, `Verification record: PASS; head abcdef1; base 1234567; patch-id ${pid}.`, SAMPLE_DIFF);
    for (const [cmd, reason] of [
      [`gh api -X PUT ${REST_PULL}/merge -f merge_method=squash`, "-f sha=<full current head SHA>"],
      [`gh api -X PUT ${REST_PULL}/merge -f sha=${LIVE_HEAD.slice(0, 7)}`, "-f sha=<full current head SHA>"],
      [`gh api -X PUT ${REST_PULL}/merge -f sha=${"a".repeat(40)}`, "currently checked head"],
      [`gh api -X PUT ${REST_PULL}/ccr/auto_merge -f merge_method=squash`, "auto-merge"],
    ]) {
      const res = runHookWithEnv(cmd, root, env);
      assert.equal(res.status, 2, `${cmd}: ${res.stderr}`);
      assert.ok(res.stderr.includes(reason), res.stderr);
    }
    const noRecord = withFakeGh(root, 12, "## Evidence\nNo verdict yet.", SAMPLE_DIFF);
    const missing = runHookWithEnv(`gh api -X PUT ${REST_PULL}/merge -f sha=${LIVE_HEAD}`, root, noRecord);
    assert.equal(missing.status, 2);
    assert.match(missing.stderr, /no Verification record/);
    const moved = withFakeGh(root, 12, `Verification record: PASS; head abcdef1; base 1234567; patch-id ${pid}.`, SAMPLE_DIFF,
      { afterDiffHead: "a".repeat(40) });
    const race = runHookWithEnv(`gh api -X PUT ${REST_PULL}/merge -f sha=${LIVE_HEAD}`, root, moved);
    assert.equal(race.status, 2);
    assert.match(race.stderr, /changed during verification/);
  });
});

test("landing hook checks the gh api ready route and leaves reads and undo routes alone", () => {
  withTemp((root) => {
    const pid = patchIdOf(SAMPLE_DIFF);
    const record = `Verification record: PASS+NOTES; head abcdef1; base 1234567; patch-id ${pid}.`;
    const ready = `gh api -X POST ${REST_PULL}/ccr/ready_for_review`;
    assert.equal(runHookWithEnv(ready, root, withFakeGh(root, 12, record, SAMPLE_DIFF)).status, 0);
    const drift = runHookWithEnv(ready, root, withFakeGh(root, 12, record, REBASED_DIFF));
    assert.equal(drift.status, 2);
    assert.match(drift.stderr, /patch-id drifted/);
    const fail = runHookWithEnv(ready, root, withFakeGh(root, 12, record.replace("PASS+NOTES", "FAIL"), SAMPLE_DIFF));
    assert.equal(fail.status, 2);
    assert.match(fail.stderr, /FAIL verdict/);

    const env = withFakeGh(root, 12, "## Evidence\nNo verdict yet.", SAMPLE_DIFF);
    for (const cmd of [
      `gh api ${REST_PULL}/merge`,
      `gh api -X DELETE ${REST_PULL}/ccr/auto_merge`,
      `gh api -X POST ${REST_PULL}/ccr/convert_to_draft`,
      `gh api ${REST_PULL}`,
    ]) {
      const res = runHookWithEnv(cmd, root, env);
      assert.equal(res.status, 0, `${cmd}: ${res.stderr}`);
    }
    assert.throws(() => readFileSync(join(root, "bin", "calls.log")), "no allowed route may call gh");
  });
});

test("landing hook blocks GraphQL ready and merge mutations wherever the query comes from", () => {
  withTemp((root) => {
    const env = withFakeGh(root, 12, "## Evidence\nNo verdict yet.", SAMPLE_DIFF);
    const ready = 'mutation { markPullRequestReadyForReview(input: {pullRequestId: "PR_x"}) { clientMutationId } }';
    writeFileSync(join(root, "ready.graphql"), ready, "utf-8");
    const escaped = JSON.stringify({ query: ready }).replace("mergePull", "merge\\u0050ull").replace("markPull", "mark\\u0050ull");
    writeFileSync(join(root, "escaped.json"), escaped, "utf-8");
    for (const [cmd, reason] of [
      [`gh api graphql -f query='${ready}'`, "markPullRequestReadyForReview"],
      [`gh api graphql -f query='mutation { mergePullRequest(input: {pullRequestId: "PR_x"}) { clientMutationId } }'`, "mergePullRequest"],
      [`gh api graphql -f query='mutation { enablePullRequestAutoMerge(input: {pullRequestId: "PR_x"}) { clientMutationId } }'`, "enablePullRequestAutoMerge"],
      ["gh api graphql -F query=@ready.graphql", "markPullRequestReadyForReview"],
      ["gh api graphql --input escaped.json", "markPullRequestReadyForReview"],
      [`gh api graphql -F query=@- <<'EOF'\n${ready}\nEOF`, "markPullRequestReadyForReview"],
      ["cat ready.graphql | gh api graphql -F query=@-", "cannot rule out"],
      ["gh api graphql -F query=@missing.graphql", "cannot rule out"],
    ]) {
      const res = runHookWithEnv(cmd, root, env);
      assert.equal(res.status, 2, `${cmd}: ${res.stderr}`);
      assert.ok(res.stderr.includes(reason), res.stderr);
    }
    const read = runHookWithEnv("gh api graphql -f query='query { viewer { login } }'", root, env);
    assert.equal(read.status, 0, read.stderr);
  });
});

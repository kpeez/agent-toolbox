import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, join, resolve } from "node:path";
import { gen, property } from "@anomaly/tear/pbt";
import { parseVerificationRecord } from "../../../../plugins/swe/skills/ship-pr/scripts/pr_body.ts";

const REPO_ROOT = resolve(import.meta.dirname, "..", "..", "..", "..");
const PR_BODY_GATE = resolve(REPO_ROOT, "plugins", "swe", "hooks", "pr-body-gate.sh");

const LIVE_HEAD = "d".repeat(40);
const STALE_HEAD = "a".repeat(40);
const LIVE_BASE = "b".repeat(40);
const SAMPLE_DIFF = [
  "diff --git a/app.ts b/app.ts",
  "index 1111111..2222222 100644",
  "--- a/app.ts",
  "+++ b/app.ts",
  "@@ -1 +1 @@",
  "-export const value = 1;",
  "+export const value = 2;",
  "",
].join("\n");
const NOISE_DIFF = SAMPLE_DIFF.replace("+export const value = 2;", "+export const value = 2; // comment");
const CODE_DIFF = SAMPLE_DIFF.replace("+export const value = 2;", "+export const value = 3;");

interface HookResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

interface CheckOutcome {
  readonly name: string;
  readonly rule: string;
  readonly ok: boolean;
  readonly detail: string;
}

function patchIdOf(diffText: string): string {
  const res = spawnSync("git", ["patch-id", "--verbatim"], {
    input: diffText,
    encoding: "utf-8",
  });
  assert.equal(res.status, 0, `git patch-id failed: ${res.stderr}`);
  const id = (res.stdout.trim().split(/\s+/)[0] ?? "").toLowerCase();
  assert.match(id, /^[0-9a-f]{40}$/);
  return id;
}

function withTempDir<T>(fn: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), "verify-pr-lifecycle-guard-"));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function writeValidBody(dir: string): string {
  const body = [
    "## Summary",
    "",
    "Verify the pull-request lifecycle hook guards.",
    "",
    "## Evidence",
    "",
    "Ran pr-body-guard cross-checks.",
    "",
    "## Risk",
    "",
    "**Reversible:** yes",
    "",
    "**Blast Radius:** local",
    "",
  ].join("\n");
  const path = join(dir, "body.md");
  writeFileSync(path, body, "utf-8");
  return path;
}

function makeFakeGhEnv(
  root: string,
  prNumber: number,
  body: string,
  diffText: string,
  opts: { head?: string; base?: string; afterDiffHead?: string; requireAllowEscape?: boolean } = {},
): NodeJS.ProcessEnv {
  const bin = join(root, "bin");
  mkdirSync(bin, { recursive: true });
  const url = `https://github.com/example/verify-pr-lifecycle/pull/${prNumber}`;
  const snap = {
    number: prNumber,
    body,
    headRefOid: opts.head ?? LIVE_HEAD,
    baseRefOid: opts.base ?? LIVE_BASE,
    url,
  };
  const afterSnap = {
    ...snap,
    headRefOid: opts.afterDiffHead ?? snap.headRefOid,
  };
  const marker = join(bin, "diff-read");
  const escMarker = join(bin, "require-allow-escape");
  rmSync(marker, { force: true });
  rmSync(escMarker, { force: true });
  if (opts.requireAllowEscape) writeFileSync(escMarker, "", "utf-8");
  writeFileSync(join(bin, "pr.json"), JSON.stringify(snap), "utf-8");
  writeFileSync(join(bin, "pr-after.json"), JSON.stringify(afterSnap), "utf-8");
  writeFileSync(join(bin, "pr.diff"), diffText, "utf-8");
  const ghPath = join(bin, "gh");
  writeFileSync(
    ghPath,
    `#!/bin/sh
if [ "$1" = "pr" ] && [ "$2" = "view" ]; then
  if [ -f "${marker}" ]; then
    cat "${join(bin, "pr-after.json")}"
  else
    cat "${join(bin, "pr.json")}"
  fi
  exit 0
fi
if [ "$1" = "pr" ] && [ "$2" = "diff" ]; then
  [ "$3" = "${url}" ] || exit 1
  if [ -f "${escMarker}" ]; then
    case " $* " in
      *" --allow-escape-sequences "*) ;;
      *)
        echo "the diff contains terminal escape sequences; pass --allow-escape-sequences to output it anyway" >&2
        exit 1
        ;;
    esac
  fi
  touch "${marker}"
  cat "${join(bin, "pr.diff")}"
  exit 0
fi
exit 1
`,
    "utf-8",
  );
  chmodSync(ghPath, 0o755);
  return {
    ...process.env,
    PATH: `${bin}${delimiter}${process.env.PATH ?? ""}`,
  };
}

function runClaudeGate(command: string, cwd: string, env: NodeJS.ProcessEnv = process.env): HookResult {
  const res = spawnSync("sh", [PR_BODY_GATE], {
    input: JSON.stringify({ tool_input: { command }, cwd }),
    encoding: "utf-8",
    env,
  });
  return { status: res.status, stdout: res.stdout, stderr: res.stderr };
}

function runAgyGate(command: string, cwd: string, env: NodeJS.ProcessEnv = process.env): HookResult {
  const res = spawnSync("sh", [PR_BODY_GATE], {
    input: JSON.stringify({
      hookEventName: "PreToolUse",
      toolCall: { name: "run_command", args: { CommandLine: command } },
      cwd,
    }),
    encoding: "utf-8",
    env,
  });
  return { status: res.status, stdout: res.stdout, stderr: res.stderr };
}

function runCheck(name: string, rule: string, fn: () => string): CheckOutcome {
  try {
    const detail = fn();
    return { name, rule, ok: true, detail };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { name, rule, ok: false, detail: message };
  }
}

function runAll(): CheckOutcome[] {
  const samplePid = patchIdOf(SAMPLE_DIFF);
  const noisePid = patchIdOf(NOISE_DIFF);
  const codePid = patchIdOf(CODE_DIFF);
  assert.notEqual(samplePid, noisePid, "verbatim patch-id must change on comment/noise edit");
  assert.notEqual(samplePid, codePid, "verbatim patch-id must change on code edit");

  const outcomes: CheckOutcome[] = [];

  outcomes.push(
    runCheck("pr_body.ts: gh pr create without --draft is rejected", "DraftUntilLandOrFinalize", () =>
      withTempDir((dir) => {
        const body = basename(writeValidBody(dir));

        const noDraft = runClaudeGate(`gh pr create --body-file ${body}`, dir);
        assert.equal(noDraft.status, 2, `expected exit 2 without --draft, got ${String(noDraft.status)}`);
        assert.match(noDraft.stderr, /--draft/, "stderr must explain --draft requirement");

        const falseDraft = runClaudeGate(`gh pr create --draft=false --body-file ${body}`, dir);
        assert.equal(falseDraft.status, 2, `expected exit 2 for --draft=false, got ${String(falseDraft.status)}`);
        assert.match(falseDraft.stderr, /--draft/);

        const agyDeny = runAgyGate(`gh pr create --body-file ${body}`, dir);
        assert.equal(agyDeny.status, 0);
        const parsed = JSON.parse(agyDeny.stdout) as { decision?: string; reason?: string };
        assert.equal(parsed.decision, "deny");
        assert.match(parsed.reason ?? "", /--draft/);

        const withDraft = runClaudeGate(`gh pr create --draft --body-file ${body}`, dir);
        assert.equal(withDraft.status, 0, `expected --draft create to pass, stderr: ${withDraft.stderr}`);

        return "rejects missing/--draft=false (Claude + Agy), allows --draft";
      }),
    ),
  );

  outcomes.push(
    runCheck("pr_body.ts: gh stack merge is rejected", "MergedPatchVerified", () =>
      withTempDir((dir) => {
        const bare = runClaudeGate("gh stack merge", dir);
        assert.equal(bare.status, 2, `expected exit 2 for gh stack merge, got ${String(bare.status)}`);
        assert.match(bare.stderr, /merge-async|reviewed head SHAs/);

        const flags = runClaudeGate("gh stack merge 12 --yes", dir);
        assert.equal(flags.status, 2);
        assert.match(flags.stderr, /merge-async|reviewed head SHAs/);

        const wrapped = runClaudeGate("sh -c 'gh stack merge --yes'", dir);
        assert.equal(wrapped.status, 2);
        assert.match(wrapped.stderr, /merge-async|reviewed head SHAs/);

        const agyDeny = runAgyGate("gh stack merge 12 --yes", dir);
        assert.equal(agyDeny.status, 0);
        const parsed = JSON.parse(agyDeny.stdout) as { decision?: string; reason?: string };
        assert.equal(parsed.decision, "deny");
        assert.match(parsed.reason ?? "", /merge-async|reviewed head SHAs/);

        return "rejects direct, flagged, wrapped, and Agy gh stack merge";
      }),
    ),
  );

  outcomes.push(
    runCheck("pr_body.ts: gh pr merge requires exact --match-head-commit (no --auto/--admin)", "MergedPatchVerified", () =>
      withTempDir((dir) => {
        const record = `Verification record: PASS; head ${LIVE_HEAD}; base ${LIVE_BASE}; patch-id ${samplePid}.`;
        const env = makeFakeGhEnv(dir, 12, record, SAMPLE_DIFF);

        const unpinned = runClaudeGate("gh pr merge 12 --squash", dir, env);
        assert.equal(unpinned.status, 2, `expected exit 2 without --match-head-commit, got ${String(unpinned.status)}`);
        assert.match(unpinned.stderr, /--match-head-commit/);

        const stale = runClaudeGate(`gh pr merge 12 --squash --match-head-commit ${STALE_HEAD}`, dir, env);
        assert.equal(stale.status, 2, `expected exit 2 for stale SHA, got ${String(stale.status)}`);
        assert.match(stale.stderr, /head changed|--match-head-commit/);

        const autoMerge = runClaudeGate(`gh pr merge 12 --auto --match-head-commit ${LIVE_HEAD}`, dir, env);
        assert.equal(autoMerge.status, 2);
        assert.match(autoMerge.stderr, /--auto/);

        const adminMerge = runClaudeGate(`gh pr merge 12 --admin --match-head-commit ${LIVE_HEAD}`, dir, env);
        assert.equal(adminMerge.status, 2);
        assert.match(adminMerge.stderr, /--admin/);

        const pinned = runClaudeGate(`gh pr merge 12 --squash --match-head-commit ${LIVE_HEAD}`, dir, env);
        assert.equal(pinned.status, 0, `expected valid pinned merge to pass, stderr: ${pinned.stderr}`);

        return "rejects unpinned/stale/--auto/--admin, allows exact live head SHA";
      }),
    ),
  );

  outcomes.push(
    runCheck("pr_body.ts: gh pr ready and merge enforce live verbatim patch-id, PASS verdict, and TOCTOU", "MergedPatchVerified", () =>
      withTempDir((dir) => {
        const passRecord = `Verification record: PASS+NOTES; head ${LIVE_HEAD}; base ${LIVE_BASE}; patch-id ${samplePid}.`;
        const failRecord = `Verification record: FAIL; head ${LIVE_HEAD}; base ${LIVE_BASE}; patch-id ${samplePid}.`;

        // Missing record
        const missingEnv = makeFakeGhEnv(dir, 12, "## Summary\n\nNo record.\n", SAMPLE_DIFF);
        const missingReady = runClaudeGate("gh pr ready 12", dir, missingEnv);
        assert.equal(missingReady.status, 2);
        assert.match(missingReady.stderr, /no Verification record/);
        const missingMerge = runClaudeGate(`gh pr merge 12 --squash --match-head-commit ${LIVE_HEAD}`, dir, missingEnv);
        assert.equal(missingMerge.status, 2);
        assert.match(missingMerge.stderr, /no Verification record/);

        // FAIL verdict
        const failEnv = makeFakeGhEnv(dir, 12, failRecord, SAMPLE_DIFF);
        const failReady = runClaudeGate("gh pr ready 12", dir, failEnv);
        assert.equal(failReady.status, 2);
        assert.match(failReady.stderr, /FAIL verdict/);
        const failMerge = runClaudeGate(`gh pr merge 12 --squash --match-head-commit ${LIVE_HEAD}`, dir, failEnv);
        assert.equal(failMerge.status, 2);
        assert.match(failMerge.stderr, /FAIL verdict/);

        // Noise/comment drift (guards against noiseCarry regression)
        const noiseEnv = makeFakeGhEnv(dir, 12, passRecord, NOISE_DIFF);
        const noiseReady = runClaudeGate("gh pr ready 12", dir, noiseEnv);
        assert.equal(noiseReady.status, 2);
        assert.match(noiseReady.stderr, /patch-id drifted/);
        const noiseMerge = runClaudeGate(`gh pr merge 12 --squash --match-head-commit ${LIVE_HEAD}`, dir, noiseEnv);
        assert.equal(noiseMerge.status, 2);
        assert.match(noiseMerge.stderr, /patch-id drifted/);

        // Code drift
        const codeEnv = makeFakeGhEnv(dir, 12, passRecord, CODE_DIFF);
        const codeMerge = runClaudeGate(`gh pr merge 12 --squash --match-head-commit ${LIVE_HEAD}`, dir, codeEnv);
        assert.equal(codeMerge.status, 2);
        assert.match(codeMerge.stderr, /patch-id drifted/);

        // TOCTOU: head moves after diff
        const toctouEnv = makeFakeGhEnv(dir, 12, passRecord, SAMPLE_DIFF, { afterDiffHead: STALE_HEAD });
        const toctouMerge = runClaudeGate(`gh pr merge 12 --squash --match-head-commit ${LIVE_HEAD}`, dir, toctouEnv);
        assert.equal(toctouMerge.status, 2);
        assert.match(toctouMerge.stderr, /changed during verification/);

        // Valid PASS+NOTES + matching live patch-id (including diffs with U+0085 escape byte)
        const escapeDiff = SAMPLE_DIFF + `-const N = "\u0085";\n`;
        const escapePid = patchIdOf(escapeDiff);
        const escapeRecord = `Verification record: PASS; head ${LIVE_HEAD}; base ${LIVE_BASE}; patch-id ${escapePid}.`;
        const escapeEnv = makeFakeGhEnv(dir, 12, escapeRecord, escapeDiff, { requireAllowEscape: true });
        const escapeReady = runClaudeGate("gh pr ready 12", dir, escapeEnv);
        assert.equal(escapeReady.status, 0, `expected escape diff ready to pass, stderr: ${escapeReady.stderr}`);
        const escapeMerge = runClaudeGate(`gh pr merge 12 --squash --match-head-commit ${LIVE_HEAD}`, dir, escapeEnv);
        assert.equal(escapeMerge.status, 0, `expected escape diff merge to pass, stderr: ${escapeMerge.stderr}`);

        const okEnv = makeFakeGhEnv(dir, 12, passRecord, SAMPLE_DIFF);
        const okReady = runClaudeGate("gh pr ready 12", dir, okEnv);
        assert.equal(okReady.status, 0, `expected ready to pass, stderr: ${okReady.stderr}`);
        const okMerge = runClaudeGate(`gh pr merge 12 --squash --match-head-commit ${LIVE_HEAD}`, dir, okEnv);
        assert.equal(okMerge.status, 0, `expected merge to pass, stderr: ${okMerge.stderr}`);

        return "rejects missing/FAIL/noise-drift/code-drift/TOCTOU, allows matching PASS+NOTES";
      }),
    ),
  );

  outcomes.push(
    runCheck("pr_body.ts: parseVerificationRecord PBT round-trips and ignores fenced decoys", "MergedPatchVerified", () => {
      const hexChar = gen.constantFrom(
        "0", "1", "2", "3", "4", "5", "6", "7",
        "8", "9", "a", "b", "c", "d", "e", "f",
        "A", "B", "C", "D", "E", "F",
      );
      const shortHexGen = gen.stringOf(hexChar, { minLength: 7, maxLength: 40 });
      const fullHexGen = gen.stringOf(hexChar, { minLength: 40, maxLength: 40 });
      const verdictGen = gen.constantFrom("PASS" as const, "PASS+NOTES" as const, "FAIL" as const);
      const formatGen = gen.constantFrom("plain" as const, "backticked" as const, "bulleted" as const);

      const report = property(
        verdictGen,
        shortHexGen,
        shortHexGen,
        fullHexGen,
        formatGen,
        gen.bool(),
        (verdict, head, base, patchId, fmt, withDecoy, cx) => {
          cx.collect(`verdict:${verdict}`);
          cx.collect(`format:${fmt}`);
          if (withDecoy) cx.collect("with-fenced-decoy");

          const decoy = withDecoy
            ? "```text\nVerification record: FAIL; head 1111111; base 2222222; patch-id " + "0".repeat(40) + ".\n```\n"
            : "";
          const line =
            fmt === "plain"
              ? `Verification record: ${verdict}; head ${head}; base ${base}; patch-id ${patchId}.`
              : fmt === "backticked"
                ? `Verification record: \`${verdict}\`; head \`${head}\`; base \`${base}\`; patch-id \`${patchId}\`.`
                : `- Verification record: \`${verdict}\`; head \`${head}\`; base \`${base}\`; patch-id \`${patchId}\`.`;

          const parsed = parseVerificationRecord(`${decoy}## Evidence\n\n${line}\n`);
          assert.deepEqual(parsed, {
            verdict,
            head: head.toLowerCase(),
            base: base.toLowerCase(),
            patchId: patchId.toLowerCase(),
          });

          if (withDecoy) {
            assert.equal(parseVerificationRecord(decoy), null);
          }
        },
      )
        .cover("verdict:PASS", 10)
        .cover("verdict:PASS+NOTES", 10)
        .cover("verdict:FAIL", 10)
        .cover("with-fenced-decoy", 10)
        .check({
          name: "pr-body-parse-verification-record",
          seed: 42n,
          maxRuns: 100,
          failureDir: "none",
        });

      assert.equal(report.status, "passed");
      return `${report.runs} PBT runs passed (all verdict/format/decoy coverage met)`;
    }),
  );

  return outcomes;
}

const outcomes = runAll();
const jsonMode = process.argv.includes("--json");
const failed = outcomes.filter((o) => !o.ok).length;

if (jsonMode) {
  process.stdout.write(`${JSON.stringify({ ok: failed === 0, outcomes })}\n`);
} else {
  for (const o of outcomes) {
    process.stdout.write(`${o.ok ? "PASS" : "FAIL"} [hook guard] ${o.name} (${o.rule}): ${o.detail}\n`);
  }
}

process.exitCode = failed === 0 ? 0 : 1;

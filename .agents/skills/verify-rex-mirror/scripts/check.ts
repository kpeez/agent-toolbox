/**
 * Verify the rex-agents mirror block lifecycle with @anomaly/tear MBT,
 * direct real-code checks, and source guards against plugins/rex-agents/.
 *
 * Exits 0 only when:
 *   - every `holds` run passes all listed invariants and all `cover` reach probes,
 *   - the open `finding` run still breaks its documented rule,
 *   - every `past bug`, `past race`, and `mutant` run breaks its target rule,
 *   - every real-code helper check and source guard passes.
 */

import { spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveTearBinaryPath } from "@anomaly/tear";
import { runCodeChecks } from "./code_checks.ts";
import { RUNS, formatAction, type Action, type RunSpec } from "./model.ts";

const THIS_FILE = fileURLToPath(import.meta.url);
const SCRIPTS_DIR = dirname(THIS_FILE);
const SKILL_DIR = resolve(SCRIPTS_DIR, "..");
const TEAR_FILE = join(SCRIPTS_DIR, "rex_mirror.tear.ts");

interface TearCoverageEntry {
  readonly label: string;
  readonly minPercent: number;
  readonly trials: number;
  readonly percent: number;
  readonly status: "met" | "insufficient";
}

interface TearLabelEntry {
  readonly tag: string;
  readonly trials: number;
  readonly steps: number;
  readonly percent: number;
}

interface TearFailureStep {
  readonly index: number;
  readonly step: Action;
}

interface TearFailureReport {
  readonly kind?: { readonly kind?: string; readonly name?: string; readonly message?: string };
  readonly origin?: { readonly operator?: string; readonly verdict?: string };
  readonly steps?: readonly TearFailureStep[];
  readonly replayToken?: string;
  readonly shrinkTrials?: number;
  readonly unshrunkSteps?: number;
}

interface TearTestReport {
  readonly testId: string;
  readonly runs: number;
  readonly passed: number;
  readonly failedRuns: number;
  readonly totalSteps: number;
  readonly status: "pass" | "fail";
  readonly failure?: TearFailureReport | null;
  readonly lastReplayToken?: string | null;
  readonly labels?: readonly TearLabelEntry[];
  readonly coverage?: readonly TearCoverageEntry[];
}

interface TearBatchOutput {
  readonly elapsedMs?: number;
  readonly status?: string;
  readonly tests?: readonly {
    readonly test: string;
    readonly status: "pass" | "fail";
    readonly report: TearTestReport;
  }[];
}

interface CliOptions {
  readonly seed: number;
  readonly holdsRuns: number;
  readonly breaksRuns: number;
  readonly verbose: boolean;
  readonly codeOnly: boolean;
  readonly modelOnly: boolean;
}

function parseArgs(argv: readonly string[]): CliOptions {
  let seed = 42;
  let holdsRuns = 400;
  let breaksRuns = 400;
  let verbose = false;
  let codeOnly = false;
  let modelOnly = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--help" || arg === "-h") {
      process.stdout.write(
        [
          "Usage: check.ts [--seed N] [--runs-holds N] [--runs-breaks N] [--verbose] [--code-only] [--model-only]",
          "",
          "Runs the @anomaly/tear rex-mirror lifecycle model suite, real-code helper checks, and source guards.",
        ].join("\n") + "\n",
      );
      process.exit(0);
    } else if (arg === "--seed" && i + 1 < argv.length) {
      seed = Number(argv[++i]);
    } else if (arg === "--runs-holds" && i + 1 < argv.length) {
      holdsRuns = Number(argv[++i]);
    } else if (arg === "--runs-breaks" && i + 1 < argv.length) {
      breaksRuns = Number(argv[++i]);
    } else if (arg === "--verbose" || arg === "-v") {
      verbose = true;
    } else if (arg === "--code-only") {
      codeOnly = true;
    } else if (arg === "--model-only") {
      modelOnly = true;
    } else {
      process.stderr.write(`Unknown argument: ${arg}\n`);
      process.exit(2);
    }
  }

  if (!Number.isInteger(seed) || seed < 0) {
    process.stderr.write(`Invalid --seed: ${String(seed)}\n`);
    process.exit(2);
  }
  if (!Number.isInteger(holdsRuns) || holdsRuns < 1) {
    process.stderr.write(`Invalid --runs-holds: ${String(holdsRuns)}\n`);
    process.exit(2);
  }
  if (!Number.isInteger(breaksRuns) || breaksRuns < 1) {
    process.stderr.write(`Invalid --runs-breaks: ${String(breaksRuns)}\n`);
    process.exit(2);
  }

  return { seed, holdsRuns, breaksRuns, verbose, codeOnly, modelOnly };
}

function runTearBatch(
  tearBin: string,
  runs: readonly RunSpec[],
  trials: number,
  seed: number,
): Map<string, TearTestReport> {
  const args = ["test", TEAR_FILE];
  for (const r of runs) {
    args.push("--test", r.id);
  }
  args.push("--runs", String(trials), "--seed", String(seed), "--json");

  const proc = spawnSync(tearBin, args, {
    cwd: SKILL_DIR,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, PBT_FAILURE_DIR: "none" },
  });

  if (proc.error) {
    throw new Error(`failed to execute tear binary (${tearBin}): ${proc.error.message}`);
  }
  if (proc.status !== 0 && proc.status !== 1) {
    throw new Error(
      `tear exited with ${String(proc.status)}:\n${(proc.stderr || proc.stdout).slice(-2000)}`,
    );
  }

  let parsed: TearBatchOutput | TearTestReport;
  try {
    parsed = JSON.parse(proc.stdout) as TearBatchOutput | TearTestReport;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`failed to parse tear JSON output (${msg}):\n${proc.stdout.slice(-2000)}`);
  }

  const out = new Map<string, TearTestReport>();
  if ("tests" in parsed && Array.isArray(parsed.tests)) {
    for (const item of parsed.tests) {
      out.set(item.test, item.report);
    }
  } else if ("testId" in parsed && typeof parsed.testId === "string") {
    out.set(parsed.testId, parsed);
  } else {
    throw new Error("unexpected tear JSON report shape");
  }
  return out;
}

function formatPath(failure: TearFailureReport): string {
  if (!failure.steps || failure.steps.length === 0) return "(empty)";
  return failure.steps.map((s) => formatAction(s.step)).join(" -> ");
}

function formatProbeSummary(report: TearTestReport): string {
  const cov = report.coverage ?? [];
  if (cov.length === 0) return "";
  return cov.map((c) => `${c.label}=${c.trials}/${report.passed}(${c.percent.toFixed(1)}%)`).join(", ");
}

function evaluateRun(run: RunSpec, report: TearTestReport | undefined, verbose: boolean): { ok: boolean; lines: string[] } {
  if (!report) {
    return {
      ok: false,
      lines: [`FAIL [${run.kind}] ${run.name}: missing Tear report for test id ${run.id}`],
    };
  }

  const breaks = run.kind !== "holds";
  if (!breaks) {
    const unmet = (report.coverage ?? []).filter((c) => c.status !== "met");
    const ok = report.status === "pass" && report.failedRuns === 0 && unmet.length === 0;
    if (ok) {
      const covCount = (report.coverage ?? []).length;
      const lines = [
        `PASS [holds] ${run.name}: ${run.rules.length} rules hold, ${report.passed} trials, ${report.totalSteps} steps, ${covCount}/${covCount} reach probes met`,
      ];
      if (verbose) {
        lines.push(`  probes: ${formatProbeSummary(report)}`);
      }
      return { ok: true, lines };
    }
    if (report.failure) {
      const op = report.failure.origin?.operator ?? report.failure.kind?.name ?? "unknown";
      const token = report.failure.replayToken ?? report.lastReplayToken ?? "";
      return {
        ok: false,
        lines: [
          `FAIL [holds] ${run.name}: ${op} breaks, path: ${formatPath(report.failure)}`,
          ...(token ? [`  replay: tear test scripts/rex_mirror.tear.ts --test ${run.id} --replay ${token}`] : []),
        ],
      };
    }
    const detail = unmet.map((c) => `${c.label} ${c.percent.toFixed(1)}% < ${c.minPercent}%`).join("; ");
    return {
      ok: false,
      lines: [`FAIL [holds] ${run.name}: reach probes unmet (${detail})`],
    };
  }

  // Expected-break run: finding, past bug, past race, or mutant.
  const expectedRule = run.rules[0]!;
  const expectedOperator = `assert:${expectedRule}`;
  if (!report.failure) {
    return {
      ok: false,
      lines: [`FAIL [${run.kind}] ${run.name}: ${expectedRule} holds after ${report.runs} trials`],
    };
  }

  const actualOp = report.failure.origin?.operator ?? "";
  const ok = report.status === "fail" && actualOp === expectedOperator;
  const path = formatPath(report.failure);
  const token = report.failure.replayToken ?? report.lastReplayToken ?? "";
  if (ok) {
    const lines = [
      `PASS [${run.kind}] ${run.name}: ${expectedRule} breaks (trial ${report.runs}, ${report.failure.steps?.length ?? 0} shrunk steps), path: ${path}`,
    ];
    if (verbose && token) {
      lines.push(`  replay: ${token}`);
    }
    return { ok: true, lines };
  }
  return {
    ok: false,
    lines: [
      `FAIL [${run.kind}] ${run.name}: broke ${actualOp || "unknown"} instead of ${expectedOperator}, path: ${path}`,
    ],
  };
}

function main(): number {
  const opts = parseArgs(process.argv.slice(2));
  const startedAt = Date.now();
  let failed = 0;

  if (!opts.codeOnly) {
    const tearBin = resolveTearBinaryPath();
    const reports = new Map<string, TearTestReport>();

    if (opts.holdsRuns === opts.breaksRuns) {
      for (const [k, v] of runTearBatch(tearBin, RUNS, opts.holdsRuns, opts.seed)) {
        reports.set(k, v);
      }
    } else {
      const holdsSpecs = RUNS.filter((r) => r.kind === "holds");
      const breaksSpecs = RUNS.filter((r) => r.kind !== "holds");
      for (const [k, v] of runTearBatch(tearBin, holdsSpecs, opts.holdsRuns, opts.seed)) {
        reports.set(k, v);
      }
      for (const [k, v] of runTearBatch(tearBin, breaksSpecs, opts.breaksRuns, opts.seed)) {
        reports.set(k, v);
      }
    }

    for (const run of RUNS) {
      const { ok, lines } = evaluateRun(run, reports.get(run.id), opts.verbose);
      if (!ok) failed += 1;
      for (const line of lines) {
        process.stdout.write(`${line}\n`);
      }
    }

    // Verify no stray .tear-failures/ artifacts were left behind.
    for (const dir of [SKILL_DIR, SCRIPTS_DIR, process.cwd()]) {
      const failDir = join(dir, ".tear-failures");
      if (existsSync(failDir)) {
        failed += 1;
        process.stdout.write(`FAIL [hygiene] unexpected .tear-failures/ directory at ${failDir}\n`);
      }
    }
  }

  if (!opts.modelOnly) {
    for (const res of runCodeChecks()) {
      if (!res.ok) failed += 1;
      process.stdout.write(`${res.ok ? "PASS" : "FAIL"} [${res.kind}] ${res.name}: ${res.detail}\n`);
    }
  }

  const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(2);
  if (failed > 0) {
    process.stdout.write(
      `${failed} check(s) failed in ${elapsedSec}s. Read SKILL.md, 'When the check fails'.\n`,
    );
    return 1;
  }
  process.stdout.write(`OK: all checks passed in ${elapsedSec}s (seed=${opts.seed}).\n`);
  return 0;
}

function isInvokedDirectly(): boolean {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(THIS_FILE);
  } catch {
    return false;
  }
}

if (isInvokedDirectly()) {
  process.exit(main());
}

/**
 * Tear MBT test suite for the plugin rollout protocol.
 *
 * Declares all 11 protocol verification runs:
 * - 3 `holds` runs (today's protocol under 1 PR / 2 Claude folders / 2 PRs)
 * - 3 `finding` runs (known open holes in today's protocol that must still fail)
 * - 4 `past bug` runs (pre-fix variants that must break their target rule)
 * - 1 `mutant` run (broken catalog check that must break EntriesPointAtFolders)
 */

import {
  assert,
  choice,
  g,
  generated,
  host,
  test,
  type Choice,
} from "@anomaly/tear/mbt";
import {
  ALL_RULES,
  EDITED,
  RolloutModel,
  TODAY_DIFFS,
  clean,
  type Diff,
  type LastStepInfo,
  type RolloutAction,
  type RolloutConfig,
  type RolloutSnapshot,
  type RuleName,
} from "./model.ts";

interface ScenarioSpec {
  readonly id: string;
  readonly description: string;
  readonly config: RolloutConfig;
  readonly rules: readonly RuleName[];
  readonly maxSteps: number;
  readonly cover?: Record<string, number>;
}

const BASE_CONFIG: RolloutConfig = {
  claudeDirs: ["c1"],
  activeDir: "c1",
  hermesDirs: ["h1", "h2"],
  prs: ["pr1"],
  diffs: TODAY_DIFFS,
  variant: "today",
};

const TWO_CLAUDE_CONFIG: RolloutConfig = {
  ...BASE_CONFIG,
  claudeDirs: ["c1", "c2"],
};

const TWO_PRS_CONFIG: RolloutConfig = {
  ...BASE_CONFIG,
  hermesDirs: ["h1"],
  prs: ["pr1", "pr2"],
};

function rulesWithout(...excluded: readonly RuleName[]): readonly RuleName[] {
  const drop = new Set(excluded);
  return ALL_RULES.filter((r) => !drop.has(r));
}

function makeRolloutTest(spec: ScenarioSpec) {
  const rolloutHost = host<
    RolloutModel,
    RolloutAction,
    LastStepInfo,
    RolloutSnapshot
  >({
    open: () => new RolloutModel(spec.config),
    act: (model, action) => model.step(action),
    observe: (model) => model.snapshot(),
  });

  return test<RolloutAction, undefined, { readonly rollout: typeof rolloutHost }>(
    {
      id: spec.id,
      description: spec.description,
      maxSteps: spec.maxSteps,
      ...(spec.cover === undefined ? {} : { cover: spec.cover }),
      hosts: { rollout: rolloutHost },
      choices(w): Choice<RolloutAction>[] {
        const snap = w.snapshots.rollout;
        if (!snap.initialized) {
          return [
            choice({ op: "init", extra: false } as const, 1),
            choice({ op: "init", extra: true } as const, 1),
          ];
        }

        // Fixed prefix order for always-available choices so Tear's shrinker
        // preserves step meanings across edits.
        const out: Choice<RolloutAction>[] = [
          choice({ op: "agentEditsCheckout" } as const, 1),
          choice({ op: "checkoutPulls" } as const, 1),
        ];

        for (const dir of spec.config.claudeDirs) {
          out.push(choice({ op: "claudeUpdates", dir } as const, 1));
        }
        if (spec.config.variant !== "externalDirs") {
          for (const dir of spec.config.hermesDirs) {
            out.push(choice({ op: "hermesInstalls", dir } as const, 1));
          }
        }

        // Conditional PR lifecycle choices follow in deterministic PR order.
        for (const pr of spec.config.prs) {
          const status = snap.pr[pr];
          if (status === "none") {
            const cleanDiffs: Diff[] = spec.config.diffs.filter((d) =>
              clean(snap.tree, d),
            );
            if (cleanDiffs.length > 0) {
              out.push(
                generated(
                  `prOpens:${pr}`,
                  g.object({
                    op: "prOpens" as const,
                    pr,
                    diff: g.element(cleanDiffs),
                  }),
                  4,
                ),
              );
            }
          } else if (status === "open") {
            out.push(choice({ op: "checksRun", pr } as const, 4));
          } else if (status === "green") {
            const prDiff = snap.diff[pr]!;
            if (clean(snap.tree, prDiff)) {
              out.push(choice({ op: "prMerges", pr } as const, 3));
            }
          }
        }

        return out;
      },
      act(w, action) {
        w.hosts.rollout.send(action);
      },
      check(w) {
        const model = w.apps.rollout;
        const snap = w.snapshots.rollout;

        for (const rule of spec.rules) {
          const result = model.checkRule(rule);
          assert(result.ok, rule, result.detail);
        }

        const last = snap.lastStep;
        if (last === null) {
          return;
        }

        switch (last.op) {
          case "init":
            w.collect(last.extra ? "init:withExtra" : "init:empty");
            break;
          case "prOpens":
            w.collect("action:PrOpens");
            if (last.diff !== undefined) {
              w.collect(`diff:${last.diff}`);
            }
            break;
          case "checksRun":
            w.collect("action:ChecksRun");
            w.collect(
              last.prResult === "green"
                ? "action:ChecksRun:green"
                : "action:ChecksRun:red",
            );
            break;
          case "prMerges":
            w.collect("action:PrMerges");
            break;
          case "claudeUpdates":
            w.collect("action:ClaudeUpdates");
            if (last.dir !== undefined) {
              w.collect(`claude:${last.dir}`);
            }
            w.collect(last.keyChanged ? "claude:updated" : "claude:unchanged");
            break;
          case "hermesInstalls":
            w.collect("action:HermesInstalls");
            if (last.dir !== undefined) {
              w.collect(`hermes:${last.dir}`);
            }
            break;
          case "agentEditsCheckout":
            w.collect("action:AgentEditsCheckout");
            break;
          case "checkoutPulls":
            w.collect("action:CheckoutPulls");
            break;
        }

        if (snap.coreRev > 0 && snap.docStepsRan) {
          w.collect("state:docStepsAfterCoreMerge");
        }
        if (snap.checkout === EDITED) {
          w.collect("state:checkoutEdited");
        }
        if (
          spec.config.prs.length >= 2 &&
          spec.config.prs.every((p) => snap.pr[p] === "merged")
        ) {
          w.collect("state:allPrsMerged");
        }
      },
    },
  );
}

const COMMON_HOLDS_COVER: Record<string, number> = {
  "init:empty": 20,
  "init:withExtra": 20,
  "action:PrOpens": 80,
  "action:ChecksRun": 70,
  "action:ChecksRun:green": 40,
  "action:ChecksRun:red": 10,
  "action:PrMerges": 30,
  "action:ClaudeUpdates": 70,
  "action:HermesInstalls": 70,
  "action:AgentEditsCheckout": 70,
  "action:CheckoutPulls": 70,
  "claude:updated": 20,
  "claude:unchanged": 50,
  "state:docStepsAfterCoreMerge": 5,
  "state:checkoutEdited": 70,
  "diff:editCore": 5,
  "diff:addExtra": 3,
  "diff:addExtraClaudeOnly": 3,
  "diff:removeExtra": 3,
  "diff:removeExtraKeepEntry": 3,
  "diff:fileInExtra": 5,
  "diff:nameExtraSkill": 5,
};

// --- Holds runs (3) ---

export const holdsTodaySinglePr = makeRolloutTest({
  id: "holds-today-single-pr",
  description:
    "today, one PR at a time, one Claude Code folder, two Hermes profiles",
  config: BASE_CONFIG,
  rules: ALL_RULES,
  maxSteps: 18,
  cover: {
    ...COMMON_HOLDS_COVER,
    "claude:c1": 70,
    "hermes:h1": 50,
    "hermes:h2": 50,
  },
});

export const holdsTodayTwoClaudeDirs = makeRolloutTest({
  id: "holds-today-two-claude-dirs",
  description: "today, two Claude Code folders",
  config: TWO_CLAUDE_CONFIG,
  rules: rulesWithout("DocStepsReachEveryFolder"),
  maxSteps: 18,
  cover: {
    ...COMMON_HOLDS_COVER,
    "claude:c1": 50,
    "claude:c2": 50,
    "hermes:h1": 50,
    "hermes:h2": 50,
  },
});

export const holdsTodayTwoPrs = makeRolloutTest({
  id: "holds-today-two-prs",
  description: "today, two PRs open at once",
  config: TWO_PRS_CONFIG,
  rules: rulesWithout("FoldersListed", "NoCrossPluginNames"),
  maxSteps: 20,
  cover: {
    ...COMMON_HOLDS_COVER,
    "claude:c1": 70,
    "hermes:h1": 70,
    "state:allPrsMerged": 10,
  },
});

// --- Open findings in today's protocol (3) ---

export const findingTwoClaudeDirs = makeRolloutTest({
  id: "finding-two-claude-dirs",
  description:
    "finding: the Claude Code update steps reach only the active config folder",
  config: TWO_CLAUDE_CONFIG,
  rules: ["DocStepsReachEveryFolder"],
  maxSteps: 18,
});

export const findingTwoPrsFoldersListed = makeRolloutTest({
  id: "finding-two-prs-folders-listed",
  description:
    "finding: two PRs pass checks on different bases and merge into an unlisted plugin folder",
  config: TWO_PRS_CONFIG,
  rules: ["FoldersListed"],
  maxSteps: 20,
});

export const findingTwoPrsCrossPlugin = makeRolloutTest({
  id: "finding-two-prs-cross-plugin",
  description:
    "finding: two PRs pass checks on different bases and merge into a cross-plugin name",
  config: TWO_PRS_CONFIG,
  rules: ["NoCrossPluginNames"],
  maxSteps: 20,
});

// --- Past bugs (4) ---

export const pastBugVersionKey = makeRolloutTest({
  id: "past-bug-version-key",
  description:
    "2352b4b, fixed by f02383d: a content change keeps the version, and the update skips it",
  config: {
    ...BASE_CONFIG,
    variant: "versionKey",
    diffs: ["editCore", "editCoreBump"],
  },
  rules: ["DocStepsReachEveryFolder"],
  maxSteps: 18,
});

export const pastBugExternalDirs = makeRolloutTest({
  id: "past-bug-external-dirs",
  description:
    "2026-11-19, fixed by 94537ee: a Hermes profile loads an agent's edits from the checkout",
  config: {
    ...BASE_CONFIG,
    variant: "externalDirs",
  },
  rules: ["NeverLoadsUncommittedEdits"],
  maxSteps: 10,
});

export const pastBugNoCatalogCheck = makeRolloutTest({
  id: "past-bug-no-catalog-check",
  description:
    "7bbb754, fixed by 0f729df: a new plugin is listed in the Claude Code catalog only",
  config: {
    ...BASE_CONFIG,
    variant: "noCatalogCheck",
    diffs: ["editCore", "addExtraClaudeOnly"],
  },
  rules: ["FoldersListed"],
  maxSteps: 14,
});

export const pastBugNoIsolationCheck = makeRolloutTest({
  id: "past-bug-no-isolation-check",
  description: "before 3cb84a7: a plugin names another plugin's skill",
  config: {
    ...BASE_CONFIG,
    variant: "noIsolationCheck",
  },
  rules: ["NoCrossPluginNames"],
  maxSteps: 14,
});

// --- Mutant (1) ---

export const mutantListedOnlyCheck = makeRolloutTest({
  id: "mutant-listed-only-check",
  description:
    "mutant: the catalog check skips entries whose folder is gone",
  config: {
    ...BASE_CONFIG,
    variant: "listedOnlyCheck",
  },
  rules: ["EntriesPointAtFolders"],
  maxSteps: 14,
});

export default holdsTodaySinglePr;

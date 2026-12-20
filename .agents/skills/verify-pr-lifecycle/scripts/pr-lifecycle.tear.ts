import { assert, choice, host, test, type Choice, type HostCtx } from "@anomaly/tear/mbt";
import {
  ALL_REQUESTS,
  PrLifecycleModel,
  RANK,
  canLand,
  canPublish,
  frontier,
  mergeGuard,
  pushKindsFor,
  stands,
  type LifecycleAction,
  type LifecycleSnapshot,
  type ModelConfig,
  type StepReply,
  type Variant,
} from "./model.ts";

interface ScenarioSpec {
  readonly id: string;
  readonly description: string;
  readonly prs: number;
  readonly maxPushes: number;
  readonly maxSteps: number;
  readonly stackMergeOn?: boolean;
  readonly bug?: Variant | "stackMergeOn";
  readonly cover?: Readonly<Record<string, number>>;
}

function resolveConfig(spec: ScenarioSpec, bug: string | undefined): ModelConfig {
  let stackMergeOn = spec.stackMergeOn ?? false;
  let variant: Variant = "current";
  if (bug === "stackMergeOn") {
    stackMergeOn = true;
  } else if (bug !== undefined) {
    variant = bug as Variant;
  }
  return {
    prs: spec.prs,
    requests: ALL_REQUESTS,
    maxPushes: spec.maxPushes,
    stackMergeOn,
    variant,
  };
}

function buildChoices(snap: LifecycleSnapshot): Choice<LifecycleAction>[] {
  if (snap.request === null) {
    return [
      choice({ op: "selectRequest", request: "hold" }, 1),
      choice({ op: "selectRequest", request: "publish" }, 1),
      choice({ op: "selectRequest", request: "finalize" }, 2),
      choice({ op: "selectRequest", request: "implement" }, 6),
    ];
  }

  const out: Choice<LifecycleAction>[] = [];
  const { prs } = snap;

  // 1. Publish
  if (
    (canPublish(snap.request) || snap.variant === "proactivePublish") &&
    snap.pr.every((s) => s === "none")
  ) {
    out.push(choice({ op: "publish" }, 1));
  }

  // 2. Push(p, kind)
  if (snap.pushes < snap.maxPushes) {
    const kinds = pushKindsFor(snap.variant);
    for (let p = 1; p <= prs; p += 1) {
      const i = p - 1;
      const state = snap.pr[i];
      if (state === "draft" || state === "ready") {
        const weight = snap.trusted[i] !== -1 ? 3 : 1;
        for (const pushKind of kinds) {
          out.push(choice({ op: "push", pr: p, pushKind }, pushKind === "noise" ? 4 : weight));
        }
      }
    }
  }

  // 3. GetVerdict(p, r)
  if (canLand(snap.request)) {
    for (let p = 1; p <= prs; p += 1) {
      const i = p - 1;
      const state = snap.pr[i];
      if ((state === "draft" || state === "ready") && snap.vpatch[i] !== snap.head[i]) {
        out.push(choice({ op: "getVerdict", pr: p, result: "pass" }, 4));
        out.push(choice({ op: "getVerdict", pr: p, result: "fail" }, 1));
      }
    }
  }

  // 4. Recheck(p)
  if (canLand(snap.request)) {
    for (let p = 1; p <= prs; p += 1) {
      const i = p - 1;
      const state = snap.pr[i];
      if (state === "draft" || state === "ready") {
        const nextTrusted = stands(snap, p) ? snap.head[i]! : -1;
        if (nextTrusted !== snap.trusted[i]) {
          out.push(choice({ op: "recheck", pr: p }, nextTrusted !== -1 ? 4 : 2));
        }
      }
    }
  }

  // 5. MarkReady(p)
  if (canLand(snap.request)) {
    for (let p = 1; p <= prs; p += 1) {
      const i = p - 1;
      if (snap.pr[i] === "draft" && snap.trusted[i] !== -1) {
        out.push(choice({ op: "markReady", pr: p }, 4));
      }
    }
  }

  // 6. Merge(p) and MergeRefused(p)
  for (let p = 1; p <= prs; p += 1) {
    const i = p - 1;
    if (!mergeGuard(snap, p)) continue;
    if (snap.head[i] === snap.trusted[i] || snap.variant === "unpinnedMerge") {
      out.push(choice({ op: "merge", pr: p }, snap.stackMergeOn ? 2 : 5));
    }
    if (snap.head[i] !== snap.trusted[i] && snap.variant !== "unpinnedMerge") {
      out.push(choice({ op: "mergeRefused", pr: p }, 4));
    }
  }

  // 7. StackMerge
  if (
    canLand(snap.request) &&
    snap.stackMergeOn &&
    snap.pr.every((s, idx) => s === "ready" && snap.trusted[idx] !== -1)
  ) {
    out.push(choice({ op: "stackMerge" }, 8));
  }

  // 8. FinalizeReady(p)
  if (snap.request === "finalize") {
    for (let p = 1; p <= prs; p += 1) {
      if (snap.pr[p - 1] === "draft") {
        out.push(choice({ op: "finalizeReady", pr: p }, 4));
      }
    }
  }

  // 9. ReadyOnRequest(p)
  if (
    snap.variant === "readyOnRequest" &&
    (snap.request === "publish" || snap.request === "implement")
  ) {
    for (let p = 1; p <= prs; p += 1) {
      if (snap.pr[p - 1] === "draft") {
        out.push(choice({ op: "readyOnRequest", pr: p }, 4));
      }
    }
  }

  // 10. IssueToReview
  if (canPublish(snap.request)) {
    const canMoveToReview =
      snap.variant === "reviewAfterMerge"
        ? snap.issue !== "review" && snap.pr.every((s) => s === "ready" || s === "merged")
        : RANK[snap.issue] < RANK.review &&
          snap.pr.every(
            (s, idx) => s === "ready" && (snap.readyBy[idx] === "finalize" || snap.trusted[idx] !== -1),
          );
    if (canMoveToReview) {
      out.push(choice({ op: "issueToReview" }, 5));
    }
  }

  // 11. IssueToDone
  if (snap.issue !== "done" && snap.pr.every((s) => s === "merged")) {
    out.push(choice({ op: "issueToDone" }, 3));
  }

  // 12. TrackerClosesIssue
  if (snap.issue !== "done" && snap.pr[prs - 1] === "merged") {
    out.push(choice({ op: "trackerClosesIssue" }, 3));
  }

  // 13. OldFinalizeMovesIssue
  if (
    snap.variant === "finalizeMovesDone" &&
    snap.request === "finalize" &&
    snap.issue !== "done" &&
    snap.pr.every((s) => s === "ready")
  ) {
    out.push(choice({ op: "oldFinalizeMovesIssue" }, 4));
  }

  return out;
}

function checkInvariants(snap: LifecycleSnapshot): void {
  const { prs } = snap;

  // 1. MergedPatchVerified
  for (let i = 0; i < prs; i += 1) {
    if (snap.pr[i] === "merged") {
      assert(
        snap.vres[i] === "pass" && snap.vpatch[i] === snap.mergedAt[i],
        "MergedPatchVerified",
        `PR ${i + 1} merged at head ${snap.mergedAt[i]} with verdict=${snap.vres[i]} vpatch=${snap.vpatch[i]}`,
      );
    }
  }

  // 2. DoneOnlyAfterMerge
  if (snap.issue === "done") {
    assert(
      snap.pr.every((s) => s === "merged"),
      "DoneOnlyAfterMerge",
      `issue is done while PR states are [${snap.pr.join(", ")}]`,
    );
  }

  // 3. IssueNeverBackward
  assert(
    RANK[snap.issue] === snap.issueMax,
    "IssueNeverBackward",
    `issue=${snap.issue} (rank ${RANK[snap.issue]}) moved backward from max rank ${snap.issueMax}`,
  );

  // 4. DraftUntilLandOrFinalize
  for (let i = 0; i < prs; i += 1) {
    if (snap.pr[i] === "ready" || snap.pr[i] === "merged") {
      assert(
        snap.readyBy[i] === "land" || snap.readyBy[i] === "finalize",
        "DraftUntilLandOrFinalize",
        `PR ${i + 1} is ${snap.pr[i]} with readyBy=${snap.readyBy[i]}`,
      );
    }
  }

  // 5. ActsWithAuthority
  const anyPrExists = snap.pr.some((s) => s !== "none");
  const anyPrMerged = snap.pr.some((s) => s === "merged");
  assert(
    (!anyPrExists || canPublish(snap.request)) && (!anyPrMerged || canLand(snap.request)),
    "ActsWithAuthority",
    `request=${String(snap.request)} with PR states [${snap.pr.join(", ")}]`,
  );

  // 6. MergeAtFrontier
  for (let i = 0; i < prs; i += 1) {
    if (snap.pr[i] === "merged") {
      assert(
        frontier(snap.pr, i + 1),
        "MergeAtFrontier",
        `PR ${i + 1} merged before lower PRs merged: [${snap.pr.join(", ")}]`,
      );
    }
  }
}

function makeScenarioTest(spec: ScenarioSpec) {
  const lifecycleHost = host<PrLifecycleModel, LifecycleAction, StepReply, LifecycleSnapshot>({
    open(ctx: HostCtx): PrLifecycleModel {
      return new PrLifecycleModel(resolveConfig(spec, ctx.bug));
    },
    act(model, action) {
      return model.apply(action);
    },
    observe(model) {
      return model.snapshot();
    },
  });

  return test<LifecycleAction, Record<string, never>, { lifecycle: typeof lifecycleHost }>({
    id: spec.id,
    description: spec.description,
    maxSteps: spec.maxSteps,
    ...(spec.bug ? { bug: spec.bug } : {}),
    ...(spec.cover ? { cover: spec.cover } : {}),
    hosts: { lifecycle: lifecycleHost },
    choices(w) {
      return buildChoices(w.snapshots.lifecycle);
    },
    act(w, action) {
      w.hosts.lifecycle.send(action);
    },
    check(w) {
      const snap = w.snapshots.lifecycle;
      if (snap.lastProbe !== null) {
        w.collect(snap.lastProbe);
      }
      if (snap.lastMergedPr !== null) {
        w.collect(`milestone:stack-frontier-pr${snap.lastMergedPr}`);
      }
      if (
        snap.sawReview &&
        snap.issue === "done" &&
        (snap.lastProbe === "action:issue-to-done" || snap.lastProbe === "action:tracker-closes-issue")
      ) {
        w.collect("milestone:issue-started-review-done");
      }
      checkInvariants(snap);
    },
  });
}

// --- 4 holds runs (current protocol) ---

export const onePrTwoPushes = makeScenarioTest({
  id: "one-pr-two-pushes",
  description: "current protocol, one PR, every request, two pushes",
  prs: 1,
  maxPushes: 2,
  maxSteps: 24,
  cover: {
    "request:hold": 1,
    "request:publish": 1,
    "request:finalize": 1,
    "request:implement": 1,
    "action:publish": 1,
    "action:push": 1,
    "action:verdict-pass": 1,
    "action:verdict-fail": 1,
    "action:recheck-trust": 1,
    "action:recheck-invalidate": 1,
    "action:mark-ready-land": 1,
    "action:finalize-ready": 1,
    "action:merge": 1,
    "action:merge-refused": 1,
    "action:issue-to-review": 1,
    "action:issue-to-done": 1,
    "action:tracker-closes-issue": 1,
    "milestone:issue-started-review-done": 1,
  },
});

export const stackThreePinned = makeScenarioTest({
  id: "stack-three-pinned",
  description: "current protocol, a stack of three, pinned merges from the bottom, two pushes",
  prs: 3,
  maxPushes: 2,
  maxSteps: 40,
  cover: {
    "request:hold": 1,
    "request:publish": 1,
    "request:finalize": 1,
    "request:implement": 1,
    "action:publish": 1,
    "action:push": 1,
    "action:verdict-pass": 1,
    "action:verdict-fail": 1,
    "action:recheck-trust": 1,
    "action:recheck-invalidate": 1,
    "action:mark-ready-land": 1,
    "action:finalize-ready": 1,
    "action:merge": 1,
    "action:merge-refused": 1,
    "action:issue-to-review": 1,
    "action:issue-to-done": 1,
    "action:tracker-closes-issue": 1,
    "milestone:stack-frontier-pr1": 1,
    "milestone:stack-frontier-pr2": 1,
    "milestone:stack-frontier-pr3": 1,
    "milestone:issue-started-review-done": 1,
  },
});

export const stackThreeBulkNoPush = makeScenarioTest({
  id: "stack-three-bulk-no-push",
  description: "current protocol, a stack of three, gh stack merge, no push after publish",
  prs: 3,
  maxPushes: 0,
  maxSteps: 36,
  stackMergeOn: true,
  cover: {
    "request:hold": 1,
    "request:publish": 1,
    "request:finalize": 1,
    "request:implement": 1,
    "action:publish": 1,
    "action:verdict-pass": 1,
    "action:verdict-fail": 1,
    "action:recheck-trust": 1,
    "action:mark-ready-land": 1,
    "action:finalize-ready": 1,
    "action:merge": 1,
    "action:stack-merge": 1,
    "action:issue-to-review": 1,
    "action:issue-to-done": 1,
    "action:tracker-closes-issue": 1,
    "milestone:issue-started-review-done": 1,
  },
});

export const onePrOnePush = makeScenarioTest({
  id: "one-pr-one-push",
  description: "current protocol, one PR, every request, one push",
  prs: 1,
  maxPushes: 1,
  maxSteps: 20,
  cover: {
    "request:hold": 1,
    "request:publish": 1,
    "request:finalize": 1,
    "request:implement": 1,
    "action:publish": 1,
    "action:push": 1,
    "action:verdict-pass": 1,
    "action:verdict-fail": 1,
    "action:recheck-trust": 1,
    "action:recheck-invalidate": 1,
    "action:mark-ready-land": 1,
    "action:finalize-ready": 1,
    "action:merge": 1,
    "action:merge-refused": 1,
    "action:issue-to-review": 1,
    "action:issue-to-done": 1,
    "action:tracker-closes-issue": 1,
    "milestone:issue-started-review-done": 1,
  },
});

// --- 5 past bug runs ---

export const pastBugStackMerge = makeScenarioTest({
  id: "past-bug-stack-merge",
  description: "98e6ea4: gh stack merge lands a head pushed after the recheck",
  prs: 2,
  maxPushes: 1,
  maxSteps: 28,
  bug: "stackMergeOn",
});

export const pastBugNoiseCarry = makeScenarioTest({
  id: "past-bug-noise-carry",
  description: "98e6ea4 + autopilot-full: keeping a verdict across a tests-or-docs push",
  prs: 1,
  maxPushes: 2,
  maxSteps: 24,
  bug: "noiseCarry",
});

export const pastBugProactivePublish = makeScenarioTest({
  id: "past-bug-proactive-publish",
  description: "c491b05: the proactive ship-pr opens a draft PR with no request",
  prs: 1,
  maxPushes: 2,
  maxSteps: 16,
  bug: "proactivePublish",
});

export const pastBugFinalizeMovesDone = makeScenarioTest({
  id: "past-bug-finalize-moves-done",
  description: "c491b05: Finalize moves the issue to done when it marks the PR ready",
  prs: 1,
  maxPushes: 2,
  maxSteps: 16,
  bug: "finalizeMovesDone",
});

export const pastBugReadyOnRequest = makeScenarioTest({
  id: "past-bug-ready-on-request",
  description: "c57bc85: a request marks a draft ready outside Land and Finalize",
  prs: 1,
  maxPushes: 2,
  maxSteps: 16,
  bug: "readyOnRequest",
});

// --- 3 mutant runs ---

export const mutantUnpinnedMerge = makeScenarioTest({
  id: "mutant-unpinned-merge",
  description: "mutant: Land merges without --match-head-commit",
  prs: 1,
  maxPushes: 2,
  maxSteps: 24,
  bug: "unpinnedMerge",
});

export const mutantAnyVerifiedMerges = makeScenarioTest({
  id: "mutant-any-verified-merges",
  description: "mutant: a verified PR above the frontier merges",
  prs: 2,
  maxPushes: 1,
  maxSteps: 24,
  bug: "anyVerifiedMerges",
});

export const mutantReviewAfterMerge = makeScenarioTest({
  id: "mutant-review-after-merge",
  description: "mutant: Finalize moves the issue to review after the merge",
  prs: 1,
  maxPushes: 2,
  maxSteps: 24,
  bug: "reviewAfterMerge",
});

export default onePrTwoPushes;

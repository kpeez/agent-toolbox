export type RequestKind = "hold" | "publish" | "finalize" | "implement";
export type PrState = "none" | "draft" | "ready" | "merged";
export type VerdictResult = "none" | "pass" | "fail";
export type ReadyBy = "none" | "land" | "finalize" | "request";
export type IssueState = "started" | "review" | "done";
export type PushKind = "code" | "noise";
export type Variant =
  | "current"
  | "noiseCarry"
  | "proactivePublish"
  | "finalizeMovesDone"
  | "readyOnRequest"
  | "unpinnedMerge"
  | "anyVerifiedMerges"
  | "reviewAfterMerge";

export type InvariantName =
  | "MergedPatchVerified"
  | "DoneOnlyAfterMerge"
  | "IssueNeverBackward"
  | "DraftUntilLandOrFinalize"
  | "ActsWithAuthority"
  | "MergeAtFrontier";

export const ALL_REQUESTS: readonly RequestKind[] = [
  "hold",
  "publish",
  "finalize",
  "implement",
];

export const ALL_INVARIANTS: readonly InvariantName[] = [
  "MergedPatchVerified",
  "DoneOnlyAfterMerge",
  "IssueNeverBackward",
  "DraftUntilLandOrFinalize",
  "ActsWithAuthority",
  "MergeAtFrontier",
];

export const RANK: Readonly<Record<IssueState, number>> = {
  started: 0,
  review: 1,
  done: 2,
};

export interface ModelConfig {
  readonly prs: number;
  readonly requests: readonly RequestKind[];
  readonly maxPushes: number;
  readonly stackMergeOn: boolean;
  readonly variant: Variant;
}

export type LifecycleAction =
  | { readonly op: "selectRequest"; readonly request: RequestKind }
  | { readonly op: "publish" }
  | { readonly op: "push"; readonly pr: number; readonly pushKind: PushKind }
  | { readonly op: "getVerdict"; readonly pr: number; readonly result: "pass" | "fail" }
  | { readonly op: "recheck"; readonly pr: number }
  | { readonly op: "markReady"; readonly pr: number }
  | { readonly op: "merge"; readonly pr: number }
  | { readonly op: "mergeRefused"; readonly pr: number }
  | { readonly op: "stackMerge" }
  | { readonly op: "finalizeReady"; readonly pr: number }
  | { readonly op: "readyOnRequest"; readonly pr: number }
  | { readonly op: "issueToReview" }
  | { readonly op: "issueToDone" }
  | { readonly op: "trackerClosesIssue" }
  | { readonly op: "oldFinalizeMovesIssue" };

export interface LifecycleSnapshot {
  readonly prs: number;
  readonly maxPushes: number;
  readonly stackMergeOn: boolean;
  readonly variant: Variant;
  readonly request: RequestKind | null;
  readonly pr: readonly PrState[];
  readonly head: readonly number[];
  readonly codeAt: readonly number[];
  readonly vres: readonly VerdictResult[];
  readonly vpatch: readonly number[];
  readonly trusted: readonly number[];
  readonly readyBy: readonly ReadyBy[];
  readonly mergedAt: readonly number[];
  readonly issue: IssueState;
  readonly issueMax: number;
  readonly pushes: number;
  readonly sawReview: boolean;
  readonly lastProbe: string | null;
  readonly lastMergedPr: number | null;
  readonly lastStackMerge: boolean;
}

export interface StepReply {
  readonly ok: boolean;
  readonly probe: string | null;
}

export function canPublish(request: RequestKind | null): boolean {
  return request === "publish" || request === "finalize" || request === "implement";
}

export function canLand(request: RequestKind | null): boolean {
  return request === "implement";
}

export function frontier(prStates: readonly PrState[], prNumber: number): boolean {
  for (let q = 0; q < prNumber - 1; q += 1) {
    if (prStates[q] !== "merged") return false;
  }
  return true;
}

export function pushKindsFor(variant: Variant): readonly PushKind[] {
  return variant === "noiseCarry" ? ["code", "noise"] : ["code"];
}

export function stands(snap: LifecycleSnapshot, prNumber: number): boolean {
  const i = prNumber - 1;
  return (
    snap.vres[i] === "pass" &&
    (snap.vpatch[i] === snap.head[i] ||
      (snap.variant === "noiseCarry" && snap.codeAt[i] <= snap.vpatch[i]))
  );
}

export function mergeGuard(snap: LifecycleSnapshot, prNumber: number): boolean {
  const i = prNumber - 1;
  return (
    canLand(snap.request) &&
    snap.pr[i] === "ready" &&
    snap.trusted[i] !== -1 &&
    (frontier(snap.pr, prNumber) || snap.variant === "anyVerifiedMerges")
  );
}

export class PrLifecycleModel {
  private readonly cfg: ModelConfig;
  private request: RequestKind | null = null;
  private readonly pr: PrState[];
  private readonly head: number[];
  private readonly codeAt: number[];
  private readonly vres: VerdictResult[];
  private readonly vpatch: number[];
  private readonly trusted: number[];
  private readonly readyBy: ReadyBy[];
  private readonly mergedAt: number[];
  private issue: IssueState = "started";
  private issueMax = 0;
  private pushes = 0;
  private sawReview = false;
  private lastProbe: string | null = null;
  private lastMergedPr: number | null = null;
  private lastStackMerge = false;

  constructor(cfg: ModelConfig) {
    this.cfg = cfg;
    this.pr = Array.from({ length: cfg.prs }, () => "none");
    this.head = Array.from({ length: cfg.prs }, () => 0);
    this.codeAt = Array.from({ length: cfg.prs }, () => 0);
    this.vres = Array.from({ length: cfg.prs }, () => "none");
    this.vpatch = Array.from({ length: cfg.prs }, () => -1);
    this.trusted = Array.from({ length: cfg.prs }, () => -1);
    this.readyBy = Array.from({ length: cfg.prs }, () => "none");
    this.mergedAt = Array.from({ length: cfg.prs }, () => -1);
  }

  private moveIssue(next: IssueState): void {
    this.issue = next;
    const rank = RANK[next];
    if (rank > this.issueMax) this.issueMax = rank;
  }

  snapshot(): LifecycleSnapshot {
    return {
      prs: this.cfg.prs,
      maxPushes: this.cfg.maxPushes,
      stackMergeOn: this.cfg.stackMergeOn,
      variant: this.cfg.variant,
      request: this.request,
      pr: [...this.pr],
      head: [...this.head],
      codeAt: [...this.codeAt],
      vres: [...this.vres],
      vpatch: [...this.vpatch],
      trusted: [...this.trusted],
      readyBy: [...this.readyBy],
      mergedAt: [...this.mergedAt],
      issue: this.issue,
      issueMax: this.issueMax,
      pushes: this.pushes,
      sawReview: this.sawReview,
      lastProbe: this.lastProbe,
      lastMergedPr: this.lastMergedPr,
      lastStackMerge: this.lastStackMerge,
    };
  }

  apply(action: LifecycleAction): StepReply {
    const snap = this.snapshot();
    this.lastMergedPr = null;
    this.lastStackMerge = false;

    switch (action.op) {
      case "selectRequest": {
        if (this.request !== null || !this.cfg.requests.includes(action.request)) {
          throw new Error(`Invalid selectRequest(${action.request}) in current state`);
        }
        this.request = action.request;
        this.lastProbe = `request:${action.request}`;
        return { ok: true, probe: this.lastProbe };
      }

      case "publish": {
        if (
          this.request === null ||
          !(canPublish(this.request) || this.cfg.variant === "proactivePublish") ||
          this.pr.some((s) => s !== "none")
        ) {
          throw new Error("Invalid publish in current state");
        }
        for (let i = 0; i < this.cfg.prs; i += 1) this.pr[i] = "draft";
        this.lastProbe = "action:publish";
        return { ok: true, probe: this.lastProbe };
      }

      case "push": {
        const i = action.pr - 1;
        if (
          this.request === null ||
          i < 0 ||
          i >= this.cfg.prs ||
          !(this.pr[i] === "draft" || this.pr[i] === "ready") ||
          this.pushes >= this.cfg.maxPushes ||
          !pushKindsFor(this.cfg.variant).includes(action.pushKind)
        ) {
          throw new Error(`Invalid push(${action.pr}, ${action.pushKind}) in current state`);
        }
        const nextHead = this.head[i]! + 1;
        this.head[i] = nextHead;
        if (action.pushKind === "code") this.codeAt[i] = nextHead;
        this.pushes += 1;
        this.lastProbe = action.pushKind === "noise" ? "action:push-noise" : "action:push";
        return { ok: true, probe: this.lastProbe };
      }

      case "getVerdict": {
        const i = action.pr - 1;
        if (
          !canLand(this.request) ||
          i < 0 ||
          i >= this.cfg.prs ||
          !(this.pr[i] === "draft" || this.pr[i] === "ready") ||
          this.vpatch[i] === this.head[i]
        ) {
          throw new Error(`Invalid getVerdict(${action.pr}, ${action.result}) in current state`);
        }
        this.vres[i] = action.result;
        this.vpatch[i] = this.head[i]!;
        this.trusted[i] = -1;
        this.lastProbe = action.result === "pass" ? "action:verdict-pass" : "action:verdict-fail";
        return { ok: true, probe: this.lastProbe };
      }

      case "recheck": {
        const i = action.pr - 1;
        if (
          !canLand(this.request) ||
          i < 0 ||
          i >= this.cfg.prs ||
          !(this.pr[i] === "draft" || this.pr[i] === "ready")
        ) {
          throw new Error(`Invalid recheck(${action.pr}) in current state`);
        }
        const nextTrusted = stands(snap, action.pr) ? this.head[i]! : -1;
        if (nextTrusted === this.trusted[i]) {
          throw new Error(`No-op recheck(${action.pr}) should not be enabled`);
        }
        this.trusted[i] = nextTrusted;
        this.lastProbe = nextTrusted !== -1 ? "action:recheck-trust" : "action:recheck-invalidate";
        return { ok: true, probe: this.lastProbe };
      }

      case "markReady": {
        const i = action.pr - 1;
        if (
          !canLand(this.request) ||
          i < 0 ||
          i >= this.cfg.prs ||
          this.pr[i] !== "draft" ||
          this.trusted[i] === -1
        ) {
          throw new Error(`Invalid markReady(${action.pr}) in current state`);
        }
        this.pr[i] = "ready";
        this.readyBy[i] = "land";
        this.lastProbe = "action:mark-ready-land";
        return { ok: true, probe: this.lastProbe };
      }

      case "merge": {
        const i = action.pr - 1;
        if (
          !mergeGuard(snap, action.pr) ||
          !(this.head[i] === this.trusted[i] || this.cfg.variant === "unpinnedMerge")
        ) {
          throw new Error(`Invalid merge(${action.pr}) in current state`);
        }
        this.pr[i] = "merged";
        this.mergedAt[i] = this.head[i]!;
        this.lastMergedPr = action.pr;
        this.lastProbe = "action:merge";
        return { ok: true, probe: this.lastProbe };
      }

      case "mergeRefused": {
        const i = action.pr - 1;
        if (
          !mergeGuard(snap, action.pr) ||
          this.head[i] === this.trusted[i] ||
          this.cfg.variant === "unpinnedMerge"
        ) {
          throw new Error(`Invalid mergeRefused(${action.pr}) in current state`);
        }
        this.trusted[i] = -1;
        this.lastProbe = "action:merge-refused";
        return { ok: true, probe: this.lastProbe };
      }

      case "stackMerge": {
        if (
          !canLand(this.request) ||
          !this.cfg.stackMergeOn ||
          !this.pr.every((s, idx) => s === "ready" && this.trusted[idx] !== -1)
        ) {
          throw new Error("Invalid stackMerge in current state");
        }
        for (let i = 0; i < this.cfg.prs; i += 1) {
          this.pr[i] = "merged";
          this.mergedAt[i] = this.head[i]!;
        }
        this.lastStackMerge = true;
        this.lastProbe = "action:stack-merge";
        return { ok: true, probe: this.lastProbe };
      }

      case "finalizeReady": {
        const i = action.pr - 1;
        if (this.request !== "finalize" || i < 0 || i >= this.cfg.prs || this.pr[i] !== "draft") {
          throw new Error(`Invalid finalizeReady(${action.pr}) in current state`);
        }
        this.pr[i] = "ready";
        this.readyBy[i] = "finalize";
        this.lastProbe = "action:finalize-ready";
        return { ok: true, probe: this.lastProbe };
      }

      case "readyOnRequest": {
        const i = action.pr - 1;
        if (
          this.cfg.variant !== "readyOnRequest" ||
          !(this.request === "publish" || this.request === "implement") ||
          i < 0 ||
          i >= this.cfg.prs ||
          this.pr[i] !== "draft"
        ) {
          throw new Error(`Invalid readyOnRequest(${action.pr}) in current state`);
        }
        this.pr[i] = "ready";
        this.readyBy[i] = "request";
        this.lastProbe = "action:ready-on-request";
        return { ok: true, probe: this.lastProbe };
      }

      case "issueToReview": {
        const allowed =
          canPublish(this.request) &&
          (this.cfg.variant === "reviewAfterMerge"
            ? this.issue !== "review" && this.pr.every((s) => s === "ready" || s === "merged")
            : RANK[this.issue] < RANK.review &&
              this.pr.every((s, idx) => s === "ready" && (this.readyBy[idx] === "finalize" || this.trusted[idx] !== -1)));
        if (!allowed) {
          throw new Error("Invalid issueToReview in current state");
        }
        this.moveIssue("review");
        this.sawReview = true;
        this.lastProbe = "action:issue-to-review";
        return { ok: true, probe: this.lastProbe };
      }

      case "issueToDone": {
        if (this.request === null || this.issue === "done" || !this.pr.every((s) => s === "merged")) {
          throw new Error("Invalid issueToDone in current state");
        }
        this.moveIssue("done");
        this.lastProbe = "action:issue-to-done";
        return { ok: true, probe: this.lastProbe };
      }

      case "trackerClosesIssue": {
        if (this.request === null || this.issue === "done" || this.pr[this.cfg.prs - 1] !== "merged") {
          throw new Error("Invalid trackerClosesIssue in current state");
        }
        this.moveIssue("done");
        this.lastProbe = "action:tracker-closes-issue";
        return { ok: true, probe: this.lastProbe };
      }

      case "oldFinalizeMovesIssue": {
        if (
          this.cfg.variant !== "finalizeMovesDone" ||
          this.request !== "finalize" ||
          this.issue === "done" ||
          !this.pr.every((s) => s === "ready")
        ) {
          throw new Error("Invalid oldFinalizeMovesIssue in current state");
        }
        this.moveIssue("done");
        this.lastProbe = "action:old-finalize-moves-issue";
        return { ok: true, probe: this.lastProbe };
      }
    }
  }
}

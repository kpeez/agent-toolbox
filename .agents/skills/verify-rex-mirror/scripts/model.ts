/**
 * Faithful TypeScript port of the rex-agents mirror block lifecycle state
 * machine (previously RexMirror.tla).
 *
 * Each action models one indivisible step of the real code under
 * plugins/rex-agents/:
 *   - hooks/mirror_hook.ts (mirrored)
 *   - scripts/rex_mirror.ts (main, withSignalHandlers, openViewer, startViewer,
 *     diedBeforeReply, remember, settleLog, onSignal)
 *   - scripts/rex_mirror_view.ts (main, status, closeBlock)
 *   - hooks/session_end.ts (main, rowFiles, settle, newestState)
 *   - scripts/wait-status.lua
 */

export const NONE = -1;
export const NOMARKER = 125; // rex_mirror.ts NO_MARKER
export const SIGTERM = 143; // 128 + 15, written by onSignal

export type Slot = "layer" | "run";
export const SLOTS: readonly Slot[] = ["layer", "run"];

export type CommandKind = "plain" | "exec";
export type KillFrom = "start" | "reading";

export type Variant =
  | "fixed"
  | "floatAsWritten"
  | "endPassRewrites"
  | "trapWrapper"
  | "noSignalHandlers"
  | "endPassAborts"
  | "noViewerClose"
  | "endPassKeepsError"
  | "rowNotAtomic"
  | "closeBeforeStatus";

export type RuleName =
  | "ExitLineWritten"
  | "ReportsCommandStatus"
  | "OneBlockPerMirror"
  | "NoLostRow"
  | "SettledBlockCloses"
  | "EndPassClosesSettledRows"
  | "NeverCloseWorking"
  | "WaiterStartedOpenSeesOutcome"
  | "LateWaiterSeesOutcome";

export const ALL_RULES: readonly RuleName[] = [
  "ExitLineWritten",
  "ReportsCommandStatus",
  "OneBlockPerMirror",
  "NoLostRow",
  "SettledBlockCloses",
  "EndPassClosesSettledRows",
  "NeverCloseWorking",
  "WaiterStartedOpenSeesOutcome",
  "LateWaiterSeesOutcome",
];

export type CmdState = "running" | "exited" | "killed";
export type MirrorPc = "start" | "log" | "armed" | "reading" | "ended" | "dead";
export type OpenPc =
  | "none"
  | "timer"
  | "inspect"
  | "layer"
  | "minimize"
  | "run"
  | "opened"
  | "rowEmpty"
  | "listed"
  | "noBlock"
  | "unknown"
  | "cancelled";
export type KnownSlot = "none" | Slot;
export type ReqState = "none" | "sent" | "opened" | "refused";
export type BlockState = "none" | "open" | "closed";
export type ViewerPc = "none" | "started" | "working" | "reading" | "closing" | "ended" | "crashed";
export type ViewerStatus = "none" | "working" | "done" | "error";
export type EndPc = "idle" | "checking" | "finished" | "aborted" | "killed";
export type EndAnswer = "gone" | "null" | "working" | "done" | "error" | "fail";
export type EndSeen = "unchecked" | EndAnswer;
export type WaiterPc = "idle" | "waiting" | "done";
export type WaiterResult = "none" | "not found" | "done" | "error" | "viewer exit";

export type BlockKey = string; // `${mirror}:${slot}`

export interface ModelConfig {
  readonly mirrors: readonly string[];
  readonly codes: readonly number[];
  readonly kinds: readonly CommandKind[];
  readonly killFrom: KillFrom;
  readonly delayZero: boolean;
  readonly layerCanFail: boolean;
  readonly replyCanTimeOut: boolean;
  readonly endOn: boolean;
  readonly endFaults: boolean;
  readonly waiterOn: boolean;
  readonly watched: string;
  readonly variant: Variant;
}

export interface ModelState {
  cmd: Record<string, CmdState>;
  cmdRc: Record<string, number>;
  marker: Record<string, number>;
  mpc: Record<string, MirrorPc>;
  opc: Record<string, OpenPc>;
  known: Record<string, KnownSlot>;
  killed: Record<string, boolean>;
  sigPending: Record<string, boolean>;
  exitLine: Record<string, number>;
  logExists: Record<string, boolean>;
  req: Record<string, Record<Slot, ReqState>>;
  callDead: Record<string, boolean>;
  block: Record<string, Record<Slot, BlockState>>;
  vpc: Record<string, Record<Slot, ViewerPc>>;
  status: Record<string, Record<Slot, ViewerStatus>>;
  shown: Record<string, Record<Slot, number>>;
  closeFailed: Record<string, Record<Slot, boolean>>;
  rows: BlockKey[];
  fileExists: boolean;
  listed: Record<string, Record<Slot, boolean>>;
  spc: EndPc;
  snapshot: BlockKey[];
  todo: BlockKey[];
  keep: BlockKey[];
  seen: Record<string, Record<Slot, EndSeen>>;
  endCloseFailed: Record<string, Record<Slot, boolean>>;
  wpc: WaiterPc;
  wresult: WaiterResult;
  wOpen: boolean;
  wBlock: [string, Slot];
}

export type Action =
  | { op: "CommandEnds"; m: string; rc: number; kind: CommandKind }
  | { op: "Kill"; m: string }
  | { op: "MirrorCreatesLog"; m: string }
  | { op: "MirrorInstallsHandlers"; m: string }
  | { op: "MirrorStartsReading"; m: string }
  | { op: "MirrorTimerFires"; m: string }
  | { op: "MirrorInspects"; m: string }
  | { op: "MirrorGetsLayer"; m: string }
  | { op: "MirrorLayerRefused"; m: string }
  | { op: "MirrorLayerGivesUp"; m: string }
  | { op: "MirrorMinimizes"; m: string }
  | { op: "MirrorGetsRun"; m: string }
  | { op: "MirrorRunRefused"; m: string }
  | { op: "MirrorRunGivesUp"; m: string }
  | { op: "MirrorRemembers"; m: string }
  | { op: "MirrorFillsRow"; m: string }
  | { op: "MirrorReadsEnd"; m: string }
  | { op: "MirrorHandlesSignal"; m: string }
  | { op: "ServerOpens"; m: string; k: Slot }
  | { op: "ServerRefuses"; m: string; k: Slot }
  | { op: "ViewerReportsWorking"; m: string; k: Slot }
  | { op: "ViewerOpensLog"; m: string; k: Slot }
  | { op: "ViewerReadsExitLine"; m: string; k: Slot }
  | { op: "ViewerClosesBlock"; m: string; k: Slot }
  | { op: "ViewerCloseFails"; m: string; k: Slot }
  | { op: "EndReads" }
  | { op: "EndChecks"; m: string; k: Slot; answer: EndAnswer }
  | { op: "EndReadsEmptyRow"; m: string; k: Slot }
  | { op: "EndCloseFails"; m: string; k: Slot; answer: EndAnswer }
  | { op: "EndKilled" }
  | { op: "EndWrites" }
  | { op: "WaiterStarts"; k: Slot }
  | { op: "WaiterWakes" };

export interface WeightedAction {
  readonly action: Action;
  readonly weight: number;
}

export type RunKind = "holds" | "finding" | "past bug" | "past race" | "mutant";

export interface RunSpec {
  readonly id: string;
  readonly name: string;
  readonly kind: RunKind;
  readonly rules: readonly RuleName[];
  readonly config: ModelConfig;
  readonly maxSteps: number;
  readonly defaultRuns: number;
  readonly cover?: Readonly<Record<string, number>>;
}

export function isSettled(v: string): v is "done" | "error" {
  return v === "done" || v === "error";
}

export function blockKey(m: string, k: Slot): BlockKey {
  return `${m}:${k}`;
}

export function parseBlockKey(key: BlockKey): [string, Slot] {
  const idx = key.indexOf(":");
  const m = key.slice(0, idx);
  const k = key.slice(idx + 1) as Slot;
  return [m, k];
}

function hasBlock(set: readonly BlockKey[], m: string, k: Slot): boolean {
  return set.includes(blockKey(m, k));
}

function addBlock(set: readonly BlockKey[], m: string, k: Slot): BlockKey[] {
  const key = blockKey(m, k);
  if (set.includes(key)) return [...set];
  return [...set, key].sort();
}

function removeBlock(set: readonly BlockKey[], m: string, k: Slot): BlockKey[] {
  const key = blockKey(m, k);
  return set.filter((x) => x !== key);
}

function perMirror<T>(mirrors: readonly string[], value: () => T): Record<string, T> {
  const out: Record<string, T> = {};
  for (const m of mirrors) out[m] = value();
  return out;
}

function perBlock<T>(mirrors: readonly string[], value: T): Record<string, Record<Slot, T>> {
  const out: Record<string, Record<Slot, T>> = {};
  for (const m of mirrors) out[m] = { layer: value, run: value };
  return out;
}

export function initState(cfg: ModelConfig): ModelState {
  return {
    cmd: perMirror(cfg.mirrors, () => "running" as CmdState),
    cmdRc: perMirror(cfg.mirrors, () => NONE),
    marker: perMirror(cfg.mirrors, () => NONE),
    mpc: perMirror(cfg.mirrors, () => "start" as MirrorPc),
    opc: perMirror(cfg.mirrors, () => "none" as OpenPc),
    known: perMirror(cfg.mirrors, () => "none" as KnownSlot),
    killed: perMirror(cfg.mirrors, () => false),
    sigPending: perMirror(cfg.mirrors, () => false),
    exitLine: perMirror(cfg.mirrors, () => NONE),
    logExists: perMirror(cfg.mirrors, () => false),
    req: perBlock<ReqState>(cfg.mirrors, "none"),
    callDead: perMirror(cfg.mirrors, () => false),
    block: perBlock<BlockState>(cfg.mirrors, "none"),
    vpc: perBlock<ViewerPc>(cfg.mirrors, "none"),
    status: perBlock<ViewerStatus>(cfg.mirrors, "none"),
    shown: perBlock<number>(cfg.mirrors, NONE),
    closeFailed: perBlock<boolean>(cfg.mirrors, false),
    rows: [],
    fileExists: false,
    listed: perBlock<boolean>(cfg.mirrors, false),
    spc: "idle",
    snapshot: [],
    todo: [],
    keep: [],
    seen: perBlock<EndSeen>(cfg.mirrors, "unchecked"),
    endCloseFailed: perBlock<boolean>(cfg.mirrors, false),
    wpc: "idle",
    wresult: "none",
    wOpen: false,
    wBlock: [cfg.watched, "layer"],
  };
}

function openFirst(cfg: ModelConfig): boolean {
  return cfg.variant === "floatAsWritten";
}

function blindFallback(cfg: ModelConfig): boolean {
  return cfg.variant === "floatAsWritten";
}

function unknownIsNoBlock(cfg: ModelConfig): boolean {
  return cfg.variant === "floatAsWritten";
}

function rowNotAtomic(cfg: ModelConfig): boolean {
  return cfg.variant === "rowNotAtomic";
}

function rewrites(cfg: ModelConfig): boolean {
  return (
    cfg.variant === "endPassRewrites" ||
    cfg.variant === "endPassAborts" ||
    cfg.variant === "endPassKeepsError"
  );
}

function closes(cfg: ModelConfig, answer: EndAnswer): boolean {
  return cfg.variant === "endPassKeepsError" ? answer === "done" : isSettled(answer);
}

function handlersOn(s: ModelState, cfg: ModelConfig, m: string): boolean {
  return (s.mpc[m] === "armed" || s.mpc[m] === "reading") && cfg.variant !== "noSignalHandlers";
}

function opening(s: ModelState, m: string): boolean {
  const o = s.opc[m];
  return (
    o === "inspect" ||
    o === "layer" ||
    o === "minimize" ||
    o === "run" ||
    o === "opened" ||
    o === "rowEmpty"
  );
}

function rowEmpty(s: ModelState, m: string, k: Slot): boolean {
  return s.opc[m] === "rowEmpty" && s.known[m] === k;
}

function alive(s: ModelState, m: string): boolean {
  return s.mpc[m] !== "dead" && s.mpc[m] !== "ended";
}

function answersFor(s: ModelState, m: string, k: Slot): EndAnswer[] {
  if (s.block[m][k] === "closed") return ["gone"];
  const st = s.status[m][k];
  return [st === "none" ? "null" : st, "fail"];
}

function closeBlock(s: ModelState, m: string, k: Slot): void {
  s.block[m][k] = "closed";
  if (s.vpc[m][k] === "closing") {
    s.vpc[m][k] = "ended";
  }
}

function settleMirror(s: ModelState, m: string, code: number): void {
  if (s.opc[m] === "listed" || s.opc[m] === "unknown") {
    s.exitLine[m] = code;
  } else {
    s.logExists[m] = false;
    if (s.opc[m] === "timer") {
      s.opc[m] = "cancelled";
    }
  }
  s.mpc[m] = "ended";
}

/**
 * Returns every action enabled in `s` under `cfg` in a canonical order.
 * Every transition allowed by the original TLA+ Next relation is included
 * with weight >= 1; weights only shape exploration balance so early-exit
 * actions do not starve deep lifecycle interleavings.
 */
export function enabledChoices(s: ModelState, cfg: ModelConfig): WeightedAction[] {
  const out: WeightedAction[] = [];

  for (const m of cfg.mirrors) {
    // CommandEnds(m, rc, kind)
    if (s.cmd[m] === "running") {
      const combos = cfg.codes.length * cfg.kinds.length;
      const early = s.opc[m] === "none" || s.opc[m] === "timer";
      const total = early ? 4 : 16;
      const w = Math.max(1, Math.round(total / combos));
      for (const rc of cfg.codes) {
        for (const kind of cfg.kinds) {
          out.push({ action: { op: "CommandEnds", m, rc, kind }, weight: w });
        }
      }
    }

    // Kill(m)
    if (!s.killed[m] && alive(s, m) && (cfg.killFrom !== "reading" || s.mpc[m] === "reading")) {
      const beforeOpen = s.mpc[m] === "start" || (s.mpc[m] === "log" && s.opc[m] === "none");
      out.push({ action: { op: "Kill", m }, weight: beforeOpen ? 2 : 8 });
    }

    // MirrorCreatesLog(m)
    if (s.mpc[m] === "start") {
      out.push({ action: { op: "MirrorCreatesLog", m }, weight: 20 });
    }

    // MirrorInstallsHandlers(m)
    if (s.mpc[m] === "log" && !opening(s, m)) {
      out.push({ action: { op: "MirrorInstallsHandlers", m }, weight: 20 });
    }

    // MirrorStartsReading(m)
    if (s.mpc[m] === "armed" && !opening(s, m)) {
      out.push({ action: { op: "MirrorStartsReading", m }, weight: 20 });
    }

    // MirrorTimerFires(m)
    if (s.mpc[m] === "reading" && s.opc[m] === "timer") {
      out.push({ action: { op: "MirrorTimerFires", m }, weight: 20 });
    }

    // MirrorInspects(m)
    if (alive(s, m) && s.opc[m] === "inspect") {
      out.push({ action: { op: "MirrorInspects", m }, weight: 20 });
    }

    // MirrorGetsLayer(m)
    if (alive(s, m) && s.opc[m] === "layer" && s.req[m].layer === "opened") {
      out.push({ action: { op: "MirrorGetsLayer", m }, weight: 20 });
    }

    // MirrorLayerRefused(m)
    if (alive(s, m) && s.opc[m] === "layer" && s.req[m].layer === "refused") {
      out.push({ action: { op: "MirrorLayerRefused", m }, weight: 20 });
    }

    // MirrorLayerGivesUp(m)
    if (
      alive(s, m) &&
      s.opc[m] === "layer" &&
      (cfg.replyCanTimeOut || s.callDead[m]) &&
      (s.req[m].layer === "sent" || s.req[m].layer === "opened")
    ) {
      out.push({ action: { op: "MirrorLayerGivesUp", m }, weight: 12 });
    }

    // MirrorMinimizes(m)
    if (alive(s, m) && s.opc[m] === "minimize") {
      out.push({ action: { op: "MirrorMinimizes", m }, weight: 20 });
    }

    // MirrorGetsRun(m)
    if (alive(s, m) && s.opc[m] === "run" && s.req[m].run === "opened") {
      out.push({ action: { op: "MirrorGetsRun", m }, weight: 20 });
    }

    // MirrorRunRefused(m)
    if (alive(s, m) && s.opc[m] === "run" && s.req[m].run === "refused") {
      out.push({ action: { op: "MirrorRunRefused", m }, weight: 20 });
    }

    // MirrorRunGivesUp(m)
    if (
      alive(s, m) &&
      s.opc[m] === "run" &&
      (cfg.replyCanTimeOut || s.callDead[m]) &&
      (s.req[m].run === "sent" || s.req[m].run === "opened")
    ) {
      out.push({ action: { op: "MirrorRunGivesUp", m }, weight: 12 });
    }

    // MirrorRemembers(m)
    if (alive(s, m) && s.opc[m] === "opened") {
      out.push({ action: { op: "MirrorRemembers", m }, weight: 20 });
    }

    // MirrorFillsRow(m)
    if (alive(s, m) && s.opc[m] === "rowEmpty") {
      out.push({ action: { op: "MirrorFillsRow", m }, weight: 12 });
    }

    // MirrorReadsEnd(m)
    if (s.mpc[m] === "reading" && !opening(s, m) && s.cmd[m] !== "running" && !s.sigPending[m]) {
      out.push({ action: { op: "MirrorReadsEnd", m }, weight: s.opc[m] === "timer" ? 10 : 20 });
    }

    // MirrorHandlesSignal(m)
    if (s.mpc[m] === "reading" && !opening(s, m) && s.sigPending[m]) {
      out.push({ action: { op: "MirrorHandlesSignal", m }, weight: 20 });
    }
  }

  for (const m of cfg.mirrors) {
    for (const k of SLOTS) {
      // ServerOpens(m, k)
      if (s.req[m][k] === "sent") {
        out.push({ action: { op: "ServerOpens", m, k }, weight: 20 });
      }

      // ServerRefuses(m, k)
      if (s.req[m][k] === "sent" && (k !== "layer" || cfg.layerCanFail)) {
        out.push({ action: { op: "ServerRefuses", m, k }, weight: 12 });
      }

      // ViewerReportsWorking(m, k)
      if (s.vpc[m][k] === "started") {
        out.push({ action: { op: "ViewerReportsWorking", m, k }, weight: 20 });
      }

      // ViewerOpensLog(m, k)
      if (s.vpc[m][k] === "working") {
        out.push({ action: { op: "ViewerOpensLog", m, k }, weight: 20 });
      }

      // ViewerReadsExitLine(m, k)
      if (s.vpc[m][k] === "reading" && s.exitLine[m] !== NONE) {
        out.push({ action: { op: "ViewerReadsExitLine", m, k }, weight: 20 });
      }

      // ViewerClosesBlock(m, k)
      if (s.vpc[m][k] === "closing") {
        out.push({ action: { op: "ViewerClosesBlock", m, k }, weight: 20 });
      }

      // ViewerCloseFails(m, k)
      if (s.vpc[m][k] === "closing") {
        out.push({ action: { op: "ViewerCloseFails", m, k }, weight: 15 });
      }

      // EndChecks(m, k, answer)
      if (s.spc === "checking" && hasBlock(s.todo, m, k) && !rowEmpty(s, m, k)) {
        for (const answer of answersFor(s, m, k)) {
          out.push({ action: { op: "EndChecks", m, k, answer }, weight: 20 });
        }
      }

      // EndReadsEmptyRow(m, k)
      if (s.spc === "checking" && hasBlock(s.todo, m, k) && rowEmpty(s, m, k)) {
        out.push({ action: { op: "EndReadsEmptyRow", m, k }, weight: 60 });
      }

      // EndCloseFails(m, k, answer)
      if (cfg.endFaults && s.spc === "checking" && hasBlock(s.todo, m, k)) {
        for (const answer of answersFor(s, m, k)) {
          if (closes(cfg, answer)) {
            out.push({ action: { op: "EndCloseFails", m, k, answer }, weight: 16 });
          }
        }
      }
    }
  }

  // EndReads
  if (cfg.endOn && s.spc === "idle") {
    let w = 1;
    if (s.fileExists) {
      const hasEmptyRow = cfg.mirrors.some((m) => s.opc[m] === "rowEmpty");
      const anyClosed = s.rows.some((key) => {
        const [m, k] = parseBlockKey(key);
        return s.block[m][k] === "closed";
      });
      const anySettledOpen = s.rows.some((key) => {
        const [m, k] = parseBlockKey(key);
        return s.block[m][k] === "open" && isSettled(s.status[m][k]);
      });
      if (hasEmptyRow) {
        w = 60;
      } else if (anyClosed) {
        w = 45;
      } else if (anySettledOpen) {
        w = 25;
      } else if (s.rows.length >= cfg.mirrors.length) {
        w = 10;
      } else {
        w = 8;
      }
    }
    out.push({ action: { op: "EndReads" }, weight: w });
  }

  // EndWrites
  if (s.spc === "checking" && s.todo.length === 0) {
    out.push({ action: { op: "EndWrites" }, weight: 25 });
  }

  // EndKilled
  if (cfg.endFaults && s.spc === "checking") {
    out.push({ action: { op: "EndKilled" }, weight: 6 });
  }

  // WaiterStarts(k)
  if (cfg.waiterOn && s.wpc === "idle") {
    for (const k of SLOTS) {
      const b = s.block[cfg.watched][k];
      if (b !== "none") {
        let w = 8;
        if (b === "closed") {
          w = 30;
        } else if (isSettled(s.status[cfg.watched][k])) {
          w = 12;
        }
        out.push({ action: { op: "WaiterStarts", k }, weight: w });
      }
    }
  }

  // WaiterWakes
  if (cfg.waiterOn && s.wpc === "waiting") {
    const [wm, wk] = s.wBlock;
    const canWake =
      isSettled(s.status[wm][wk]) ||
      s.vpc[wm][wk] === "crashed" ||
      s.block[wm][wk] === "closed";
    if (canWake) {
      out.push({ action: { op: "WaiterWakes" }, weight: 25 });
    }
  }

  return out;
}

/**
 * Applies `action` to `s` in place and returns the reach-probe labels fired by
 * this step.
 */
export function applyAction(s: ModelState, cfg: ModelConfig, action: Action): string[] {
  const probes: string[] = [];

  switch (action.op) {
    case "CommandEnds": {
      const { m, rc, kind } = action;
      s.cmd[m] = "exited";
      s.cmdRc[m] = rc;
      s.marker[m] = cfg.variant === "trapWrapper" && kind === "exec" ? NONE : rc;
      probes.push("cmd:ended");
      break;
    }

    case "Kill": {
      const { m } = action;
      const armed = handlersOn(s, cfg, m);
      s.killed[m] = true;
      if (s.cmd[m] === "running") {
        s.cmd[m] = "killed";
        s.cmdRc[m] = SIGTERM;
      }
      if (armed) {
        s.sigPending[m] = true;
        probes.push("kill:armed");
      } else {
        s.mpc[m] = "dead";
        probes.push("kill:dead");
      }
      s.callDead[m] = s.callDead[m] || s.opc[m] === "layer" || s.opc[m] === "run";
      break;
    }

    case "MirrorCreatesLog": {
      const { m } = action;
      s.mpc[m] = "log";
      s.opc[m] = cfg.delayZero && openFirst(cfg) ? "inspect" : "none";
      s.logExists[m] = true;
      break;
    }

    case "MirrorInstallsHandlers": {
      const { m } = action;
      s.mpc[m] = cfg.delayZero && !openFirst(cfg) ? "armed" : "reading";
      if (!cfg.delayZero) {
        s.opc[m] = "timer";
      } else if (!openFirst(cfg)) {
        s.opc[m] = "inspect";
      }
      break;
    }

    case "MirrorStartsReading": {
      s.mpc[action.m] = "reading";
      probes.push("mirror:delay0-reading");
      break;
    }

    case "MirrorTimerFires": {
      s.opc[action.m] = "inspect";
      probes.push("mirror:timer-fired");
      break;
    }

    case "MirrorInspects": {
      const { m } = action;
      s.opc[m] = "layer";
      s.req[m].layer = "sent";
      s.callDead[m] = false;
      break;
    }

    case "MirrorGetsLayer": {
      const { m } = action;
      s.opc[m] = "minimize";
      s.known[m] = "layer";
      probes.push("mirror:got-layer");
      break;
    }

    case "MirrorLayerRefused": {
      const { m } = action;
      s.opc[m] = "run";
      s.req[m].run = "sent";
      s.callDead[m] = false;
      probes.push("mirror:layer-refused");
      break;
    }

    case "MirrorLayerGivesUp": {
      const { m } = action;
      s.callDead[m] = false;
      if (blindFallback(cfg)) {
        s.opc[m] = "run";
        s.req[m].run = "sent";
      } else {
        s.opc[m] = "unknown";
      }
      probes.push("mirror:layer-gives-up");
      break;
    }

    case "MirrorMinimizes": {
      s.opc[action.m] = "opened";
      break;
    }

    case "MirrorGetsRun": {
      const { m } = action;
      s.opc[m] = "opened";
      s.known[m] = "run";
      probes.push("mirror:got-run");
      break;
    }

    case "MirrorRunRefused": {
      s.opc[action.m] = "noBlock";
      probes.push("mirror:run-refused");
      break;
    }

    case "MirrorRunGivesUp": {
      s.opc[action.m] = unknownIsNoBlock(cfg) ? "noBlock" : "unknown";
      probes.push("mirror:run-gives-up");
      break;
    }

    case "MirrorRemembers": {
      const { m } = action;
      const slot = s.known[m];
      if (slot === "none") {
        throw new Error(`MirrorRemembers(${m}) called with known=none`);
      }
      s.opc[m] = rowNotAtomic(cfg) ? "rowEmpty" : "listed";
      s.rows = addBlock(s.rows, m, slot);
      s.fileExists = true;
      if (!rowNotAtomic(cfg)) {
        s.listed[m][slot] = true;
      }
      probes.push(slot === "layer" ? "mirror:opened-layer" : "mirror:fallback-run");
      if (s.spc === "checking") {
        probes.push("interleaving:remember-during-end");
      }
      if (
        cfg.mirrors.length >= 2 &&
        cfg.mirrors.every((mm) => SLOTS.some((kk) => s.block[mm][kk] !== "none"))
      ) {
        probes.push("two:both-opened");
      }
      break;
    }

    case "MirrorFillsRow": {
      const { m } = action;
      const slot = s.known[m];
      if (slot === "none") {
        throw new Error(`MirrorFillsRow(${m}) called with known=none`);
      }
      s.opc[m] = "listed";
      s.listed[m][slot] = true;
      probes.push("mirror:filled-row");
      break;
    }

    case "MirrorReadsEnd": {
      const { m } = action;
      const code = s.marker[m] !== NONE ? s.marker[m] : NOMARKER;
      settleMirror(s, m, code);
      if (s.opc[m] === "cancelled") {
        probes.push("mirror:timer-cancelled");
      } else if (s.exitLine[m] === 0) {
        probes.push("mirror:exit-0");
      } else if (s.exitLine[m] === 1) {
        probes.push("mirror:exit-1");
      } else if (s.exitLine[m] === NOMARKER) {
        probes.push("mirror:exit-nomarker");
      }
      break;
    }

    case "MirrorHandlesSignal": {
      const { m } = action;
      settleMirror(s, m, SIGTERM);
      probes.push("mirror:handled-signal");
      if (s.opc[m] === "cancelled") {
        probes.push("mirror:timer-cancelled");
      } else if (s.exitLine[m] === SIGTERM) {
        probes.push("mirror:exit-sigterm");
      }
      break;
    }

    case "ServerOpens": {
      const { m, k } = action;
      s.req[m][k] = "opened";
      s.block[m][k] = "open";
      s.vpc[m][k] = "started";
      probes.push(k === "layer" ? "server:opens-layer" : "server:opens-run");
      break;
    }

    case "ServerRefuses": {
      const { m, k } = action;
      s.req[m][k] = "refused";
      probes.push(k === "layer" ? "server:refuses-layer" : "server:refuses-run");
      break;
    }

    case "ViewerReportsWorking": {
      const { m, k } = action;
      s.vpc[m][k] = "working";
      s.status[m][k] = "working";
      probes.push("viewer:working");
      break;
    }

    case "ViewerOpensLog": {
      const { m, k } = action;
      if (s.logExists[m]) {
        s.vpc[m][k] = "reading";
        probes.push("viewer:opens-log");
      } else {
        s.vpc[m][k] = "crashed";
        probes.push("viewer:log-missing-crash");
      }
      break;
    }

    case "ViewerReadsExitLine": {
      const { m, k } = action;
      if (cfg.variant === "closeBeforeStatus") {
        s.block[m][k] = "closed";
        s.vpc[m][k] = "ended";
      } else {
        const hadLog = s.logExists[m];
        const nextStatus: ViewerStatus = s.exitLine[m] === 0 ? "done" : "error";
        s.status[m][k] = nextStatus;
        s.shown[m][k] = s.exitLine[m];
        s.logExists[m] = false;
        s.vpc[m][k] = !hadLog
          ? "crashed"
          : cfg.variant === "noViewerClose"
            ? "ended"
            : "closing";
        probes.push(nextStatus === "done" ? "viewer:status-done" : "viewer:status-error");
      }
      break;
    }

    case "ViewerClosesBlock": {
      closeBlock(s, action.m, action.k);
      probes.push("viewer:closed-block");
      break;
    }

    case "ViewerCloseFails": {
      const { m, k } = action;
      s.vpc[m][k] = "ended";
      s.closeFailed[m][k] = true;
      probes.push("viewer:close-failed");
      break;
    }

    case "EndReads": {
      if (s.fileExists) {
        s.spc = "checking";
        s.snapshot = [...s.rows];
        s.todo = [...s.rows];
        probes.push("end:reads-nonempty");
        if (s.snapshot.length >= 2) {
          probes.push("two:both-in-snapshot");
        }
      } else {
        s.spc = "finished";
        probes.push("end:reads-empty");
      }
      break;
    }

    case "EndChecks": {
      const { m, k, answer } = action;
      s.seen[m][k] = answer;
      s.todo = removeBlock(s.todo, m, k);
      if (answer === "fail" && cfg.variant === "endPassAborts") {
        s.spc = "aborted";
        probes.push("end:saw-fail");
      } else if (closes(cfg, answer)) {
        closeBlock(s, m, k);
        if (!rewrites(cfg)) {
          s.rows = removeBlock(s.rows, m, k);
        }
        probes.push("end:closed-settled");
      } else {
        if (answer !== "gone") {
          s.keep = addBlock(s.keep, m, k);
        }
        if (!rewrites(cfg) && answer === "gone") {
          s.rows = removeBlock(s.rows, m, k);
        }
        if (answer === "gone") {
          probes.push("end:saw-gone");
        } else if (answer === "fail") {
          probes.push("end:saw-fail");
        } else {
          probes.push("end:kept-working");
        }
      }
      break;
    }

    case "EndReadsEmptyRow": {
      s.todo = removeBlock(s.todo, action.m, action.k);
      probes.push("end:reads-empty-row");
      break;
    }

    case "EndCloseFails": {
      const { m, k, answer } = action;
      s.seen[m][k] = answer;
      s.todo = removeBlock(s.todo, m, k);
      s.endCloseFailed[m][k] = true;
      probes.push("end:close-failed");
      break;
    }

    case "EndKilled": {
      s.spc = "killed";
      probes.push("end:killed");
      break;
    }

    case "EndWrites": {
      s.spc = "finished";
      if (rewrites(cfg)) {
        s.rows = [...s.keep];
        s.fileExists = s.keep.length > 0;
      }
      probes.push("end:finished");
      if (
        s.snapshot.length >= 2 &&
        s.snapshot.every((key) => {
          const [mm, kk] = parseBlockKey(key);
          return isSettled(s.seen[mm][kk]) && s.block[mm][kk] === "closed";
        })
      ) {
        probes.push("two:end-closed-both");
      }
      break;
    }

    case "WaiterStarts": {
      const { k } = action;
      const m = cfg.watched;
      const blk = s.block[m][k];
      s.wBlock = [m, k];
      s.wOpen = blk === "open";
      if (blk === "closed") {
        s.wpc = "done";
        s.wresult = "not found";
        probes.push("waiter:started-late-closed");
      } else if (isSettled(s.status[m][k])) {
        s.wpc = "done";
        s.wresult = s.status[m][k];
        probes.push("waiter:started-open-immediate");
      } else if (s.vpc[m][k] === "crashed") {
        s.wpc = "done";
        s.wresult = "viewer exit";
        probes.push("waiter:started-open-crashed");
      } else {
        s.wpc = "waiting";
        probes.push("waiter:started-open-waits");
      }
      break;
    }

    case "WaiterWakes": {
      const [m, k] = s.wBlock;
      if (isSettled(s.status[m][k])) {
        s.wresult = s.status[m][k];
        probes.push("waiter:woke-settled");
      } else {
        s.wresult = "viewer exit";
        probes.push("waiter:woke-viewer-exit");
      }
      s.wpc = "done";
      break;
    }

    default: {
      const _exhaustive: never = action;
      return _exhaustive;
    }
  }

  return probes;
}

export interface RuleCheckResult {
  readonly ok: boolean;
  readonly detail: string;
}

export function checkRule(s: ModelState, cfg: ModelConfig, rule: RuleName): RuleCheckResult {
  switch (rule) {
    case "ExitLineWritten": {
      for (const m of cfg.mirrors) {
        const gone = s.mpc[m] === "ended" || s.mpc[m] === "dead";
        const anyBlock = SLOTS.some((k) => s.block[m][k] !== "none");
        if (gone && anyBlock && s.exitLine[m] === NONE) {
          return {
            ok: false,
            detail: `mirror ${m} is ${s.mpc[m]} with block=${JSON.stringify(s.block[m])} and exitLine=NONE`,
          };
        }
      }
      return { ok: true, detail: "" };
    }

    case "ReportsCommandStatus": {
      for (const m of cfg.mirrors) {
        if (s.exitLine[m] !== NONE) {
          const matchesCmd = s.exitLine[m] === s.cmdRc[m];
          const matchesKill = s.killed[m] && s.exitLine[m] === SIGTERM;
          if (!matchesCmd && !matchesKill) {
            return {
              ok: false,
              detail: `mirror ${m} wrote exitLine=${s.exitLine[m]} for cmdRc=${s.cmdRc[m]} (killed=${String(s.killed[m])})`,
            };
          }
        }
      }
      return { ok: true, detail: "" };
    }

    case "OneBlockPerMirror": {
      for (const m of cfg.mirrors) {
        const opened = SLOTS.filter((k) => s.block[m][k] !== "none");
        if (opened.length > 1) {
          return {
            ok: false,
            detail: `mirror ${m} opened ${opened.length} blocks (${opened.join(", ")})`,
          };
        }
      }
      return { ok: true, detail: "" };
    }

    case "NoLostRow": {
      for (const m of cfg.mirrors) {
        for (const k of SLOTS) {
          if (s.listed[m][k] && s.block[m][k] === "open" && !hasBlock(s.rows, m, k)) {
            return {
              ok: false,
              detail: `open listed block ${m}:${k} missing from rows=${JSON.stringify(s.rows)}`,
            };
          }
        }
      }
      return { ok: true, detail: "" };
    }

    case "SettledBlockCloses": {
      for (const m of cfg.mirrors) {
        for (const k of SLOTS) {
          const ended = s.vpc[m][k] === "ended" || s.vpc[m][k] === "crashed";
          if (isSettled(s.status[m][k]) && ended && s.block[m][k] === "open" && !s.closeFailed[m][k]) {
            return {
              ok: false,
              detail: `settled block ${m}:${k} (status=${s.status[m][k]}, vpc=${s.vpc[m][k]}) stayed open without closeFailed`,
            };
          }
        }
      }
      return { ok: true, detail: "" };
    }

    case "EndPassClosesSettledRows": {
      if (s.spc === "finished" || s.spc === "aborted") {
        for (const key of s.snapshot) {
          const [m, k] = parseBlockKey(key);
          if (s.seen[m][k] === "unchecked") {
            return {
              ok: false,
              detail: `session_end ${s.spc} with snapshot row ${key} still unchecked`,
            };
          }
          if (isSettled(s.seen[m][k]) && s.block[m][k] !== "closed" && !s.endCloseFailed[m][k]) {
            return {
              ok: false,
              detail: `session_end ${s.spc} saw ${key}=${s.seen[m][k]} but block stayed ${s.block[m][k]} without endCloseFailed`,
            };
          }
        }
      }
      return { ok: true, detail: "" };
    }

    case "NeverCloseWorking": {
      for (const m of cfg.mirrors) {
        for (const k of SLOTS) {
          if (s.block[m][k] === "closed" && !isSettled(s.status[m][k])) {
            return {
              ok: false,
              detail: `block ${m}:${k} closed while status=${s.status[m][k]}`,
            };
          }
        }
      }
      return { ok: true, detail: "" };
    }

    case "WaiterStartedOpenSeesOutcome": {
      if (s.wpc === "done" && s.wOpen && !isSettled(s.wresult)) {
        return {
          ok: false,
          detail: `waiter started on open block ${s.wBlock[0]}:${s.wBlock[1]} got result=${JSON.stringify(s.wresult)}`,
        };
      }
      return { ok: true, detail: "" };
    }

    case "LateWaiterSeesOutcome": {
      if (s.wpc === "done" && !isSettled(s.wresult)) {
        return {
          ok: false,
          detail: `waiter on block ${s.wBlock[0]}:${s.wBlock[1]} (wOpen=${String(s.wOpen)}) got result=${JSON.stringify(s.wresult)}`,
        };
      }
      return { ok: true, detail: "" };
    }

    default: {
      const _exhaustive: never = rule;
      return _exhaustive;
    }
  }
}

export function formatAction(a: Action): string {
  switch (a.op) {
    case "CommandEnds":
      return `CommandEnds(${a.m}, rc=${a.rc}, ${a.kind})`;
    case "EndReads":
    case "EndKilled":
    case "EndWrites":
    case "WaiterWakes":
      return a.op;
    case "WaiterStarts":
      return `WaiterStarts(${a.k})`;
    case "EndChecks":
    case "EndCloseFails":
      return `${a.op}(${a.m}, ${a.k}, ${a.answer})`;
    case "ServerOpens":
    case "ServerRefuses":
    case "ViewerReportsWorking":
    case "ViewerOpensLog":
    case "ViewerReadsExitLine":
    case "ViewerClosesBlock":
    case "ViewerCloseFails":
    case "EndReadsEmptyRow":
      return `${a.op}(${a.m}, ${a.k})`;
    default:
      return `${a.op}(${a.m})`;
  }
}

const BASE: ModelConfig = {
  mirrors: ["m1"],
  codes: [0, 1],
  kinds: ["plain", "exec"],
  killFrom: "start",
  delayZero: false,
  layerCanFail: true,
  replyCanTimeOut: false,
  endOn: true,
  endFaults: true,
  waiterOn: true,
  watched: "m1",
  variant: "fixed",
};

const TWO: Partial<ModelConfig> = {
  mirrors: ["m1", "m2"],
  kinds: ["plain"],
  waiterOn: false,
  delayZero: true,
  layerCanFail: false,
};

function cfg(overrides: Partial<ModelConfig> = {}): ModelConfig {
  return { ...BASE, ...overrides };
}

function rulesWithout(...omit: RuleName[]): RuleName[] {
  const excluded = new Set<RuleName>(omit);
  return ALL_RULES.filter((r) => !excluded.has(r));
}

export const RUNS: readonly RunSpec[] = [
  // Current code (3 holds runs; obsolete statechart chart.cfg run dropped because
  // its 4-rule single-mirror subspace is strictly covered by holds-delay-nonzero).
  {
    id: "holds-delay-zero",
    name: "current code, delay 0, one mirror, a stop at any step, late replies",
    kind: "holds",
    rules: rulesWithout("LateWaiterSeesOutcome"),
    config: cfg({ delayZero: true, replyCanTimeOut: true }),
    maxSteps: 36,
    defaultRuns: 400,
    cover: {
      "mirror:delay0-reading": 10,
      "mirror:opened-layer": 10,
      "mirror:fallback-run": 2,
      "mirror:layer-gives-up": 10,
      "mirror:run-gives-up": 2,
      "mirror:run-refused": 2,
      "kill:dead": 2,
      "kill:armed": 10,
      "mirror:handled-signal": 10,
      "mirror:exit-0": 2,
      "mirror:exit-1": 2,
      "viewer:closed-block": 10,
      "viewer:close-failed": 10,
      "end:closed-settled": 0,
      "end:saw-gone": 0,
      "end:close-failed": 0,
      "end:killed": 2,
      "waiter:started-open-waits": 10,
      "waiter:woke-settled": 10,
      "waiter:started-late-closed": 1,
    },
  },
  {
    id: "holds-delay-nonzero",
    name: "current code, delay above 0, one mirror, a stop at any step, late replies",
    kind: "holds",
    rules: rulesWithout("LateWaiterSeesOutcome"),
    config: cfg({ replyCanTimeOut: true }),
    maxSteps: 38,
    defaultRuns: 400,
    cover: {
      "mirror:timer-fired": 25,
      "mirror:timer-cancelled": 5,
      "mirror:opened-layer": 5,
      "mirror:fallback-run": 2,
      "mirror:layer-gives-up": 5,
      "mirror:handled-signal": 10,
      "viewer:closed-block": 5,
      "viewer:close-failed": 5,
      "end:closed-settled": 0,
      "end:saw-gone": 0,
      "waiter:started-open-waits": 10,
      "waiter:woke-settled": 10,
    },
  },
  {
    id: "holds-two-mirrors",
    name: "current code, two mirrors",
    kind: "holds",
    rules: rulesWithout("WaiterStartedOpenSeesOutcome", "LateWaiterSeesOutcome"),
    config: cfg(TWO),
    maxSteps: 52,
    defaultRuns: 400,
    cover: {
      "two:both-opened": 25,
      "two:both-in-snapshot": 5,
      "interleaving:remember-during-end": 2,
      "end:closed-settled": 1,
      "end:close-failed": 1,
      "end:killed": 5,
      "viewer:closed-block": 20,
      "viewer:close-failed": 10,
    },
  },

  // Documented open finding on current code (must still break!).
  {
    id: "finding-late-waiter",
    name: "finding: a waiter that starts after the close gets 'not found'",
    kind: "finding",
    rules: ["LateWaiterSeesOutcome"],
    config: cfg(),
    maxSteps: 36,
    defaultRuns: 200,
  },

  // Past bugs: the floating open as first written (5 runs).
  {
    id: "bug-float-delay0-exit-line",
    name: "the first floating open: at delay 0, a stop during the open leaves the block working",
    kind: "past bug",
    rules: ["ExitLineWritten"],
    config: cfg({ variant: "floatAsWritten", delayZero: true }),
    maxSteps: 30,
    defaultRuns: 200,
  },
  {
    id: "bug-float-second-block",
    name: "the first floating open: a new_layer reply after its client died opens a second block",
    kind: "past bug",
    rules: ["OneBlockPerMirror"],
    config: cfg({ variant: "floatAsWritten", replyCanTimeOut: true }),
    maxSteps: 36,
    defaultRuns: 200,
  },
  {
    id: "bug-float-two-viewers-crash",
    name: "the first floating open: of two blocks, one viewer crashes and leaves a settled block open",
    kind: "past bug",
    rules: ["SettledBlockCloses"],
    config: cfg({ variant: "floatAsWritten", replyCanTimeOut: true }),
    maxSteps: 40,
    defaultRuns: 400,
  },
  {
    id: "bug-float-late-reply-no-exit",
    name: "the first floating open: a late reply leaves a block with no exit line, working forever",
    kind: "past bug",
    rules: ["ExitLineWritten"],
    config: cfg({ variant: "floatAsWritten", replyCanTimeOut: true }),
    maxSteps: 36,
    defaultRuns: 200,
  },
  {
    id: "bug-float-late-reply-waiter",
    name: "the first floating open: a late reply leaves a viewer that crashes before a waiter sees the status",
    kind: "past bug",
    rules: ["WaiterStartedOpenSeesOutcome"],
    config: cfg({ variant: "floatAsWritten", replyCanTimeOut: true }),
    maxSteps: 40,
    defaultRuns: 400,
  },

  // Other past bugs: each variant is the code before its fix (7 runs).
  {
    id: "bug-end-rewrites-concurrent",
    name: "the rewriting session_end: it loses a row that remember writes during the pass",
    kind: "past bug",
    rules: ["NoLostRow"],
    config: cfg({ ...TWO, variant: "endPassRewrites", endFaults: false }),
    maxSteps: 48,
    defaultRuns: 300,
  },
  {
    id: "bug-end-rewrites-close-fail",
    name: "the rewriting session_end: it drops the row of a block whose close failed",
    kind: "past bug",
    rules: ["NoLostRow"],
    config: cfg({ variant: "endPassRewrites" }),
    maxSteps: 38,
    defaultRuns: 400,
  },
  {
    id: "bug-trap-wrapper-marker",
    name: "2a8e0e6: the EXIT-trap wrapper loses the marker",
    kind: "past bug",
    rules: ["ReportsCommandStatus"],
    config: cfg({ variant: "trapWrapper", kinds: ["exec"] }),
    maxSteps: 36,
    defaultRuns: 200,
  },
  {
    id: "bug-no-signal-handlers",
    name: "d53f272: a mirror with no signal handlers leaves the block working",
    kind: "past bug",
    rules: ["ExitLineWritten"],
    config: cfg({ variant: "noSignalHandlers", killFrom: "reading" }),
    maxSteps: 36,
    defaultRuns: 200,
  },
  {
    id: "bug-end-aborts-unreadable",
    name: "d53f272: session_end aborts on one unreadable row",
    kind: "past bug",
    rules: ["EndPassClosesSettledRows"],
    config: cfg({ ...TWO, variant: "endPassAborts" }),
    maxSteps: 48,
    defaultRuns: 300,
  },
  {
    id: "bug-no-viewer-close",
    name: "9338e63: the viewer never closes its block",
    kind: "past bug",
    rules: ["SettledBlockCloses"],
    config: cfg({ variant: "noViewerClose" }),
    maxSteps: 36,
    defaultRuns: 200,
  },
  {
    id: "bug-end-keeps-error",
    name: "9338e63: session_end keeps error blocks",
    kind: "past bug",
    rules: ["EndPassClosesSettledRows"],
    config: cfg({ variant: "endPassKeepsError" }),
    maxSteps: 40,
    defaultRuns: 400,
  },

  // Past race (KP-678).
  {
    id: "race-row-not-atomic",
    name: "KP-678: remember creates its row file empty, and session_end skips a row it reads empty",
    kind: "past race",
    rules: ["EndPassClosesSettledRows"],
    config: cfg({ variant: "rowNotAtomic" }),
    maxSteps: 38,
    defaultRuns: 400,
  },

  // Mutants for the rules that no past bug broke (2 runs).
  {
    id: "mutant-close-before-status-working",
    name: "mutant: the viewer closes before it reports the status",
    kind: "mutant",
    rules: ["NeverCloseWorking"],
    config: cfg({ variant: "closeBeforeStatus" }),
    maxSteps: 36,
    defaultRuns: 200,
  },
  {
    id: "mutant-close-before-status-waiter",
    name: "mutant: the viewer closes before it reports the status",
    kind: "mutant",
    rules: ["WaiterStartedOpenSeesOutcome"],
    config: cfg({ variant: "closeBeforeStatus" }),
    maxSteps: 38,
    defaultRuns: 300,
  },
];

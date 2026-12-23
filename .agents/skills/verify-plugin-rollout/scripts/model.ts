/**
 * Protocol state machine for plugin rollout verification.
 *
 * Faithful port of the rollout protocol: PRs opening with clean diffs,
 * `check.py` running on a branch from main at check time, non-strict squash
 * merges resetting rollout flags, Claude Code updates keyed on HEAD SHA (or
 * manifest version in the `versionKey` past bug), Hermes profile installs (or
 * `skills.external_dirs` in the `externalDirs` past bug), and live checkout
 * edits and pulls.
 */

export type Catalog = "claude" | "codex";

export type Diff =
  | "editCore"
  | "editCoreBump"
  | "addExtra"
  | "addExtraClaudeOnly"
  | "removeExtra"
  | "removeExtraKeepEntry"
  | "fileInExtra"
  | "nameExtraSkill";

export type Variant =
  | "today"
  | "versionKey"
  | "externalDirs"
  | "noCatalogCheck"
  | "noIsolationCheck"
  | "listedOnlyCheck";

export type PrStatus = "none" | "open" | "green" | "red" | "merged";

export type RuleName =
  | "DocStepsReachEveryFolder"
  | "NeverLoadsUncommittedEdits"
  | "FoldersListed"
  | "EntriesPointAtFolders"
  | "NoCrossPluginNames";

export interface Tree {
  readonly extra: boolean;
  readonly entry: {
    readonly claude: boolean;
    readonly codex: boolean;
  };
  readonly names: boolean;
}

export interface RolloutConfig {
  readonly claudeDirs: readonly string[];
  readonly activeDir: string;
  readonly hermesDirs: readonly string[];
  readonly prs: readonly string[];
  readonly diffs: readonly Diff[];
  readonly variant: Variant;
}

export type RolloutAction =
  | { readonly op: "init"; readonly extra: boolean }
  | { readonly op: "prOpens"; readonly pr: string; readonly diff: Diff }
  | { readonly op: "checksRun"; readonly pr: string }
  | { readonly op: "prMerges"; readonly pr: string }
  | { readonly op: "claudeUpdates"; readonly dir: string }
  | { readonly op: "hermesInstalls"; readonly dir: string }
  | { readonly op: "agentEditsCheckout" }
  | { readonly op: "checkoutPulls" };

export interface LastStepInfo {
  readonly op: RolloutAction["op"];
  readonly extra?: boolean;
  readonly pr?: string;
  readonly diff?: Diff;
  readonly prResult?: "green" | "red";
  readonly dir?: string;
  readonly keyChanged?: boolean;
}

export interface RolloutSnapshot {
  readonly initialized: boolean;
  readonly tree: Tree;
  readonly coreRev: number;
  readonly head: number;
  readonly version: number;
  readonly pr: Record<string, PrStatus>;
  readonly diff: Record<string, Diff>;
  readonly installed: Record<string, number>;
  readonly key: Record<string, number>;
  readonly checkout: number;
  readonly ran: Record<string, boolean>;
  readonly loaded: Record<string, number>;
  readonly docStepsRan: boolean;
  readonly lastStep: LastStepInfo | null;
}

export interface RuleCheckResult {
  readonly ok: boolean;
  readonly detail: string;
}

export const CATALOGS: readonly Catalog[] = ["claude", "codex"];
export const EDITED = -1;

export const ALL_DIFFS: readonly Diff[] = [
  "editCore",
  "editCoreBump",
  "addExtra",
  "addExtraClaudeOnly",
  "removeExtra",
  "removeExtraKeepEntry",
  "fileInExtra",
  "nameExtraSkill",
];

export const TODAY_DIFFS: readonly Diff[] = [
  "editCore",
  "addExtra",
  "addExtraClaudeOnly",
  "removeExtra",
  "removeExtraKeepEntry",
  "fileInExtra",
  "nameExtraSkill",
];

export const ALL_RULES: readonly RuleName[] = [
  "DocStepsReachEveryFolder",
  "NeverLoadsUncommittedEdits",
  "FoldersListed",
  "EntriesPointAtFolders",
  "NoCrossPluginNames",
];

const VALID_VARIANTS: ReadonlySet<Variant> = new Set([
  "today",
  "versionKey",
  "externalDirs",
  "noCatalogCheck",
  "noIsolationCheck",
  "listedOnlyCheck",
]);

const VALID_DIFFS: ReadonlySet<Diff> = new Set(ALL_DIFFS);

export function foldersListedIn(t: Tree): boolean {
  return !t.extra || (t.entry.claude && t.entry.codex);
}

export function entriesPointIn(t: Tree): boolean {
  return !(t.entry.claude || t.entry.codex) || t.extra;
}

export function noNamesIn(t: Tree): boolean {
  return !(t.names && t.extra);
}

export function applyDiff(t: Tree, d: Diff): Tree {
  switch (d) {
    case "addExtra":
      return {
        extra: true,
        entry: { claude: true, codex: true },
        names: t.names,
      };
    case "addExtraClaudeOnly":
      return {
        extra: true,
        entry: { claude: true, codex: false },
        names: t.names,
      };
    case "removeExtra":
      return {
        extra: false,
        entry: { claude: false, codex: false },
        names: t.names,
      };
    case "removeExtraKeepEntry":
      return {
        extra: false,
        entry: { claude: false, codex: true },
        names: t.names,
      };
    case "fileInExtra":
      return {
        extra: true,
        entry: { claude: t.entry.claude, codex: t.entry.codex },
        names: t.names,
      };
    case "nameExtraSkill":
      return {
        extra: t.extra,
        entry: { claude: t.entry.claude, codex: t.entry.codex },
        names: true,
      };
    case "editCore":
    case "editCoreBump":
      return {
        extra: t.extra,
        entry: { claude: t.entry.claude, codex: t.entry.codex },
        names: t.names,
      };
  }
}

export function clean(t: Tree, d: Diff): boolean {
  if (d === "addExtra" || d === "addExtraClaudeOnly") {
    return !t.extra;
  }
  if (d === "removeExtra" || d === "removeExtraKeepEntry") {
    return t.extra;
  }
  return true;
}

/** The two check.py checks that the rollout needs: plugin_catalogs.py and plugin_isolation.py. */
export function gate(t: Tree, variant: Variant): boolean {
  if (variant !== "noCatalogCheck" && !foldersListedIn(t)) {
    return false;
  }
  if (
    variant !== "noCatalogCheck" &&
    variant !== "listedOnlyCheck" &&
    !entriesPointIn(t)
  ) {
    return false;
  }
  if (variant !== "noIsolationCheck" && !noNamesIn(t)) {
    return false;
  }
  return true;
}

export function validateConfig(config: RolloutConfig): void {
  if (!config.claudeDirs.includes(config.activeDir)) {
    throw new Error(
      `Invalid config: activeDir "${config.activeDir}" must be in claudeDirs`,
    );
  }
  if (!VALID_VARIANTS.has(config.variant)) {
    throw new Error(`Invalid config: unknown variant "${String(config.variant)}"`);
  }
  for (const d of config.diffs) {
    if (!VALID_DIFFS.has(d)) {
      throw new Error(`Invalid config: unknown diff "${String(d)}"`);
    }
  }
  if (
    config.diffs.includes("editCoreBump") &&
    config.variant !== "versionKey"
  ) {
    throw new Error(
      'Invalid config: "editCoreBump" requires variant "versionKey"',
    );
  }
  const claudeSet = new Set(config.claudeDirs);
  for (const h of config.hermesDirs) {
    if (claudeSet.has(h)) {
      throw new Error(
        `Invalid config: folder "${h}" cannot be in both claudeDirs and hermesDirs`,
      );
    }
  }
}

export class RolloutModel {
  readonly config: RolloutConfig;
  readonly dirs: readonly string[];
  private readonly claudeSet: ReadonlySet<string>;
  private readonly hermesSet: ReadonlySet<string>;
  private initialized: boolean;
  private tree: Tree;
  private coreRev: number;
  private head: number;
  private version: number;
  private readonly pr: Record<string, PrStatus>;
  private readonly diff: Record<string, Diff>;
  private readonly installed: Record<string, number>;
  private readonly key: Record<string, number>;
  private checkout: number;
  private readonly ran: Record<string, boolean>;
  private lastStep: LastStepInfo | null;

  constructor(config: RolloutConfig) {
    validateConfig(config);
    this.config = config;
    this.dirs = [...config.claudeDirs, ...config.hermesDirs];
    this.claudeSet = new Set(config.claudeDirs);
    this.hermesSet = new Set(config.hermesDirs);
    this.initialized = false;
    this.tree = {
      extra: false,
      entry: { claude: false, codex: false },
      names: false,
    };
    this.coreRev = 0;
    this.head = 0;
    this.version = 0;
    this.pr = {};
    this.diff = {};
    for (const p of config.prs) {
      this.pr[p] = "none";
      this.diff[p] = "editCore";
    }
    this.installed = {};
    this.ran = {};
    for (const d of this.dirs) {
      this.installed[d] = 0;
      this.ran[d] = true;
    }
    this.key = {};
    for (const d of config.claudeDirs) {
      this.key[d] = 0;
    }
    this.checkout = 0;
    this.lastStep = null;
  }

  step(action: RolloutAction): LastStepInfo {
    switch (action.op) {
      case "init": {
        if (this.initialized) {
          throw new Error("init action called more than once");
        }
        this.initialized = true;
        this.tree = {
          extra: action.extra,
          entry: { claude: action.extra, codex: action.extra },
          names: false,
        };
        this.lastStep = { op: "init", extra: action.extra };
        return this.lastStep;
      }

      case "prOpens": {
        if (!this.initialized) {
          throw new Error("prOpens called before init");
        }
        if (this.pr[action.pr] !== "none") {
          throw new Error(`prOpens(${action.pr}): PR status is ${this.pr[action.pr]}`);
        }
        if (!this.config.diffs.includes(action.diff)) {
          throw new Error(`prOpens(${action.pr}): diff ${action.diff} not in config`);
        }
        if (!clean(this.tree, action.diff)) {
          throw new Error(`prOpens(${action.pr}): diff ${action.diff} is not clean on current tree`);
        }
        this.diff[action.pr] = action.diff;
        this.pr[action.pr] = "open";
        this.lastStep = { op: "prOpens", pr: action.pr, diff: action.diff };
        return this.lastStep;
      }

      case "checksRun": {
        if (!this.initialized) {
          throw new Error("checksRun called before init");
        }
        if (this.pr[action.pr] !== "open") {
          throw new Error(`checksRun(${action.pr}): PR status is ${this.pr[action.pr]}`);
        }
        const prDiff = this.diff[action.pr]!;
        const passes =
          clean(this.tree, prDiff) &&
          gate(applyDiff(this.tree, prDiff), this.config.variant);
        const result: "green" | "red" = passes ? "green" : "red";
        this.pr[action.pr] = result;
        this.lastStep = {
          op: "checksRun",
          pr: action.pr,
          diff: prDiff,
          prResult: result,
        };
        return this.lastStep;
      }

      case "prMerges": {
        if (!this.initialized) {
          throw new Error("prMerges called before init");
        }
        if (this.pr[action.pr] !== "green") {
          throw new Error(`prMerges(${action.pr}): PR status is ${this.pr[action.pr]}`);
        }
        const prDiff = this.diff[action.pr]!;
        if (!clean(this.tree, prDiff)) {
          throw new Error(`prMerges(${action.pr}): diff ${prDiff} conflicts with main`);
        }
        this.tree = applyDiff(this.tree, prDiff);
        if (prDiff === "editCore" || prDiff === "editCoreBump") {
          this.coreRev += 1;
        }
        if (prDiff === "editCoreBump") {
          this.version += 1;
        }
        this.head += 1;
        this.pr[action.pr] = "merged";
        for (const d of this.dirs) {
          this.ran[d] = false;
        }
        this.lastStep = { op: "prMerges", pr: action.pr, diff: prDiff };
        return this.lastStep;
      }

      case "claudeUpdates": {
        if (!this.initialized) {
          throw new Error("claudeUpdates called before init");
        }
        if (!this.claudeSet.has(action.dir)) {
          throw new Error(`claudeUpdates(${action.dir}): not a Claude config folder`);
        }
        const nextKey =
          this.config.variant === "versionKey" ? this.version : this.head;
        const keyChanged = nextKey !== this.key[action.dir];
        if (keyChanged) {
          this.installed[action.dir] = this.coreRev;
        }
        this.key[action.dir] = nextKey;
        this.ran[action.dir] = true;
        this.lastStep = {
          op: "claudeUpdates",
          dir: action.dir,
          keyChanged,
        };
        return this.lastStep;
      }

      case "hermesInstalls": {
        if (!this.initialized) {
          throw new Error("hermesInstalls called before init");
        }
        if (!this.hermesSet.has(action.dir)) {
          throw new Error(`hermesInstalls(${action.dir}): not a Hermes profile`);
        }
        if (this.config.variant === "externalDirs") {
          throw new Error("hermesInstalls is disabled in externalDirs variant");
        }
        this.installed[action.dir] = this.coreRev;
        this.ran[action.dir] = true;
        this.lastStep = { op: "hermesInstalls", dir: action.dir };
        return this.lastStep;
      }

      case "agentEditsCheckout": {
        if (!this.initialized) {
          throw new Error("agentEditsCheckout called before init");
        }
        this.checkout = EDITED;
        this.lastStep = { op: "agentEditsCheckout" };
        return this.lastStep;
      }

      case "checkoutPulls": {
        if (!this.initialized) {
          throw new Error("checkoutPulls called before init");
        }
        this.checkout = this.coreRev;
        this.lastStep = { op: "checkoutPulls" };
        return this.lastStep;
      }
    }
  }

  /** Before 94537ee, a Hermes profile read the checkout through skills.external_dirs. */
  loaded(dir: string): number {
    if (this.hermesSet.has(dir) && this.config.variant === "externalDirs") {
      return this.checkout;
    }
    return this.installed[dir]!;
  }

  /**
   * The update steps that the docs give. The Claude Code steps name no
   * config folder, so they reach the active one. Each Hermes profile is named.
   */
  documented(dir: string): boolean {
    if (this.claudeSet.has(dir)) {
      return dir === this.config.activeDir;
    }
    return this.config.variant !== "externalDirs";
  }

  docStepsRan(): boolean {
    for (const d of this.dirs) {
      if (this.documented(d) && !this.ran[d]) {
        return false;
      }
    }
    return true;
  }

  checkRule(rule: RuleName): RuleCheckResult {
    switch (rule) {
      case "DocStepsReachEveryFolder": {
        if (!this.docStepsRan()) {
          return { ok: true, detail: "" };
        }
        const stale = this.dirs.filter((d) => this.loaded(d) !== this.coreRev);
        if (stale.length === 0) {
          return { ok: true, detail: "" };
        }
        const desc = stale.map((d) => `${d}=${this.loaded(d)}`).join(", ");
        return {
          ok: false,
          detail: `documented update steps ran, but ${desc} (expected coreRev=${this.coreRev})`,
        };
      }

      case "NeverLoadsUncommittedEdits": {
        const dirty = this.dirs.filter((d) => this.loaded(d) === EDITED);
        if (dirty.length === 0) {
          return { ok: true, detail: "" };
        }
        return {
          ok: false,
          detail: `folder(s) ${dirty.join(", ")} load uncommitted checkout edits`,
        };
      }

      case "FoldersListed": {
        if (foldersListedIn(this.tree)) {
          return { ok: true, detail: "" };
        }
        return {
          ok: false,
          detail: `extra plugin folder exists on main, but catalogs={claude:${this.tree.entry.claude}, codex:${this.tree.entry.codex}}`,
        };
      }

      case "EntriesPointAtFolders": {
        if (entriesPointIn(this.tree)) {
          return { ok: true, detail: "" };
        }
        return {
          ok: false,
          detail: `catalog entry points at missing extra folder: catalogs={claude:${this.tree.entry.claude}, codex:${this.tree.entry.codex}}`,
        };
      }

      case "NoCrossPluginNames": {
        if (noNamesIn(this.tree)) {
          return { ok: true, detail: "" };
        }
        return {
          ok: false,
          detail: "extra plugin folder exists on main while another plugin names its skill",
        };
      }
    }
  }

  snapshot(): RolloutSnapshot {
    const loadedMap: Record<string, number> = {};
    for (const d of this.dirs) {
      loadedMap[d] = this.loaded(d);
    }
    return {
      initialized: this.initialized,
      tree: {
        extra: this.tree.extra,
        entry: {
          claude: this.tree.entry.claude,
          codex: this.tree.entry.codex,
        },
        names: this.tree.names,
      },
      coreRev: this.coreRev,
      head: this.head,
      version: this.version,
      pr: { ...this.pr },
      diff: { ...this.diff },
      installed: { ...this.installed },
      key: { ...this.key },
      checkout: this.checkout,
      ran: { ...this.ran },
      loaded: loadedMap,
      docStepsRan: this.docStepsRan(),
      lastStep: this.lastStep === null ? null : { ...this.lastStep },
    };
  }
}

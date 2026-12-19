/**
 * Tear MBT test definitions for the rex-agents mirror block lifecycle.
 *
 * Exports one Tear `test(...)` per entry in `RUNS` (3 `holds` configs with
 * explicit `cover` reach probes, 1 open `finding`, 12 `past bug` runs,
 * 1 `past race` run, and 2 `mutant` runs).
 */

import { assert, choice, host, test, type Choice, type Test } from "@anomaly/tear/mbt";
import {
  RUNS,
  applyAction,
  checkRule,
  enabledChoices,
  initState,
  type Action,
  type ModelState,
  type RunSpec,
} from "./model.ts";

interface SimApp {
  state: ModelState;
  stepProbes: string[];
}

interface SimSnap {
  state: ModelState;
  stepProbes: string[];
}

function buildTest(run: RunSpec): Test {
  const simHost = host<SimApp, Action, null, SimSnap>({
    open(): SimApp {
      return {
        state: initState(run.config),
        stepProbes: [],
      };
    },
    act(app, action): null {
      app.stepProbes = applyAction(app.state, run.config, action);
      return null;
    },
    observe(app): SimSnap {
      return {
        state: structuredClone(app.state),
        stepProbes: [...app.stepProbes],
      };
    },
  });

  return test<Action, undefined, { sim: typeof simHost }>({
    id: run.id,
    description: `[${run.kind}] ${run.name}`,
    maxSteps: run.maxSteps,
    ...(run.cover ? { cover: run.cover } : {}),
    hosts: { sim: simHost },
    choices(w): Choice<Action>[] {
      const snap = w.snapshots.sim;
      return enabledChoices(snap.state as ModelState, run.config).map((entry) =>
        choice(entry.action, entry.weight),
      );
    },
    act(w, action): void {
      w.hosts.sim.send(action);
    },
    check(w): void {
      const snap = w.snapshots.sim;
      for (const tag of snap.stepProbes) {
        w.collect(tag);
      }
      for (const rule of run.rules) {
        const res = checkRule(snap.state as ModelState, run.config, rule);
        assert(res.ok, rule, res.detail);
      }
    },
  });
}

function testById(id: string): Test {
  const spec = RUNS.find((r) => r.id === id);
  if (!spec) throw new Error(`Unknown run id: ${id}`);
  return buildTest(spec);
}

// Current code (holds)
export const holdsDelayZero = testById("holds-delay-zero");
export const holdsDelayNonzero = testById("holds-delay-nonzero");
export const holdsTwoMirrors = testById("holds-two-mirrors");

// Documented open finding on current code
export const findingLateWaiter = testById("finding-late-waiter");

// Past bugs: first floating open (5 runs)
export const bugFloatDelay0ExitLine = testById("bug-float-delay0-exit-line");
export const bugFloatSecondBlock = testById("bug-float-second-block");
export const bugFloatTwoViewersCrash = testById("bug-float-two-viewers-crash");
export const bugFloatLateReplyNoExit = testById("bug-float-late-reply-no-exit");
export const bugFloatLateReplyWaiter = testById("bug-float-late-reply-waiter");

// Other past bugs (7 runs)
export const bugEndRewritesConcurrent = testById("bug-end-rewrites-concurrent");
export const bugEndRewritesCloseFail = testById("bug-end-rewrites-close-fail");
export const bugTrapWrapperMarker = testById("bug-trap-wrapper-marker");
export const bugNoSignalHandlers = testById("bug-no-signal-handlers");
export const bugEndAbortsUnreadable = testById("bug-end-aborts-unreadable");
export const bugNoViewerClose = testById("bug-no-viewer-close");
export const bugEndKeepsError = testById("bug-end-keeps-error");

// Past race (KP-678)
export const raceRowNotAtomic = testById("race-row-not-atomic");

// Mutants (2 runs)
export const mutantCloseBeforeStatusWorking = testById("mutant-close-before-status-working");
export const mutantCloseBeforeStatusWaiter = testById("mutant-close-before-status-waiter");

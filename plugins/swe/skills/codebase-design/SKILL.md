---
name: codebase-design
description: "Sketch types, signatures, and module boundaries before code, design a consequential new interface, or review existing modules for deepening refactors that cut coupling and caller complexity. Use for 'architect this', 'design the interface', or module boundary reviews. Report-only for reviews; implementation is separate."
argument-hint: "<interface or module>"
---

# Codebase design: deep modules

The goal of module design is **depth**: substantial behavior behind a small,
clear interface. Use the project's established terms when they communicate
better than generic labels.

Pick the mode:

- **Design a new interface or module shape** (before writing code that crosses
  a function boundary): follow [Design mode](#design-mode).
- **Review existing modules** (surface coupling and propose deepening
  refactors): follow [Review mode](#review-mode).

## Vocabulary

- **Module.** Anything with an interface and an implementation (function, class,
  package, or slice).
- **Interface.** Everything a caller must know (types, invariants, ordering,
  error modes, config, cost). **Depth** is caller leverage per unit of
  interface.
- **Seam / Adapter.** Where an interface lives and a concrete implementation
  satisfying it.

## Key tests

- **Deletion test.** Imagine deleting the module. If complexity vanishes, it is
  a pass-through wrapper; if complexity reappears across N callers, it earns
  its keep.
- **Interface as test seam.** Callers and tests cross the same public seam.
  Guard external data at system boundaries, trust internal types, and encode
  stateful or heavily branched domains in explicit data structures instead of
  scattered conditionals.
- **Reader load.** Collapse wrappers and shrink mutable scope when tracing
  requires jumping across layers that do not pay for themselves.

## Design mode

1. `1-trace-and-map-callers`: Trace every system the change touches, map
   representative callers and the behavior they need, and name the data shape
   and single owner of each piece of state.
2. `2-weigh-trade-offs`: Decide from real callers, side effects, and external
   contracts whether to inject dependencies, return computed results, or hide
   incidental complexity (retries, device placement, tokenization). Do not
   assume pure functions or extra indirection are automatically better.
3. `3-specify-the-interface`: Specify types, signatures, invariants, ordering,
   error modes, defaults, and costs, and show one concrete caller use.
4. `4-compare-shapes`: When a real trade-off exists or the design has no
   precedent in the codebase, sketch two or three competing shapes side by side
   using [interface design](references/interface-design.md) and pick the shape
   where each state has one owner and callers need to know least. Do not invent
   alternatives for an obvious interface. If workarounds repeat during the
   build, redesign the shape instead of patching around it.

## Review mode

Surface architectural friction and propose **deepening opportunities**:
refactors that turn shallow wrappers into deep modules. A review reports only
and does not authorize implementation. Read [review details](references/review.md)
for friction signals, ranking, and output fields.

1. `1-explore-friction`: Explore the requested area and its callers for
   friction.
2. `2-apply-deletion-test`: Apply the deletion test to each candidate module.
3. `3-report-candidates`: Report candidates with strength, or state that no
   refactor is recommended.
4. `4-interview-on-chosen-design`: Settle a chosen design with the user via
   [interview-user](../interview-user/SKILL.md) and classify its dependencies
   with [deepening](references/deepening.md).

Reply with the report only. Implementation is a separate task routed to
`refactor-structure`.

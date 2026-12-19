# Property-based and stateful testing

Read this reference when many domain values share a broad invariant (Rung 4)
or when action sequences, retries, crashes, or concurrency expose state rules
(Rung 3). Property and stateful tests run directly against the real
implementation in one language, with automatic shrinking and zero model-to-code
drift.

## Match the tool to the language

Use the library the repository already uses. When adding a new one, ask the
user once with the concrete property or state machine you would write.

| Language | Stateless PBT (Rung 4) | Stateful / simulation (Rung 3) |
| --- | --- | --- |
| Python | `Hypothesis` (`@given`) | `Hypothesis` `RuleBasedStateMachine`, bounded Python BFS over real calls, or `sys.addaudithook` crash injection |
| TypeScript / JS | `fast-check`, `@anomaly/tear/pbt` | `@anomaly/tear/mbt` (deterministic clock/network/browser/MySQL/Durable Objects), `fast-check` `modelRun`/`asyncModelRun` |
| Rust | `proptest`, `tear-pbt` | `tear-host`, `proptest-state-machine` |
| Swift | `TearPBT` | `TearHost` |
| Go | `rapid` | `rapid.StateMachine` |
| Java / JVM | `jqwik` | `jqwik` stateful chains |
| Solidity (EVM) | `Echidna`, `Medusa` | `Echidna` / `Medusa` invariant sequences |

Note: `anomalyco/tear` provides native deterministic simulation and PBT for
TypeScript, Rust, and Swift only (with portable `tpbt1_`/`tpbt2_` replay
tokens); use `Hypothesis` or bounded Python BFS for Python codebases.

## Property catalog (weakest to strongest)

| Property | Shape | Where it applies |
| --- | --- | --- |
| No crash | returns or raises documented error | Decoders on untrusted bytes (rarely enough alone) |
| Type preserved | output matches schema/type | Coercers, validators |
| Invariant | holds before and after every step | Transforms, data structures, data-split disjointness, gradient/mask boundaries |
| Conservation | totals, membership, or mass preserved | Ledgers, queues, batching, partitioning |
| Monotonicity / bounds | ordered input preserves ordered output | Scoring, pricing, rate limits |
| Idempotence | `f(f(x)) == f(x)` | Normalization, formatting, deduplication |
| Cheap verifier | `is_sorted(sort(xs))` | Complex algorithms with cheap checkers |
| Algebra | commutativity, associativity, identity | Combining or merge operations |
| Round trip / inverse | `decode(encode(x)) == x` | Serializers, parsers, codecs |
| Independent oracle | `fast(x) == naive_reference(x)` | Optimized kernels (e.g., chunked vs naive attention), refactors |

Assert the strongest property the code supports. A property that checks only
"no crash" rarely justifies the dependency. First check whether a small
refactor exposes a stronger relation:

- **Extract the pure core:** separate calculation from I/O, then assert
  invariants or an independent oracle on the pure core.
- **Add the missing inverse or structured IR:** split AST/model construction
  from string rendering so `parse(render(x)) == x` catches escaping bugs.
- **Return a value instead of mutating in place**, or inject module-level
  constants/bounds so generators reach `0`, `1`, and max limits.

If no algebraic or stateful property exists after checking those seams, check
Rungs 1 and 2 before falling back to a Rung 5 example test.

## Stateful machines, bounded BFS, and reach probes (Rung 3)

For workflows, state transitions, caches, and concurrency:

1. **Stateful PBT (`Hypothesis` `RuleBasedStateMachine`, `fast-check`
   `modelRun`, `@anomaly/tear/mbt`):** Define rules/actions that drive the real
   code, maintain a tiny independent reference model, and assert `@invariant`
   checks after every step.
2. **Bounded single-language BFS:** When the state space is small and hashable
   (for example, 3 items, depth 7, a few thousand to 100k states), a short BFS
   calling the real functions exhaustively checks every reachable action order
   and prints the shortest failing path directly — with no second spec
   language.
3. **Mandatory reach probes and red-mutant diffing:** Randomized or
   derandomized stateful machines can silently skip preconditions and leave
   branches untested. Before deleting legacy tests that a stateful machine
   replaces, verify with a reach probe (counters or event logs under the
   committed settings) that every rule and target branch executes, and diff
   red-mutant sets so no guarded contract loses coverage.

## Strategy and generator rules

- State the invariant in plain language first. If it is unclear, do not write
  a property test.
- **Put constraints in the strategy, not in `assume()`.** Heavy `assume()`
  filters waste the budget, and contradictory filters pass having run zero
  cases. Use bounded strategies (`min_value=1`), `st.builds`, or
  `st.composite`.
- **Pin known boundaries with `@example(...)`** (empty, single element,
  duplicates, zero, negative, max value, and shrunk historical bug repros) so
  every run executes them.
- **Set `deadline=None`** on real I/O or slower harnesses so slow machines do
  not cause flakes that get the suite deleted.
- **Never recompute production logic in the oracle.** Exception: `f(x) == f(x)`
  is a genuine determinism property when `f` touches dicts, sets, hashing,
  concurrency, or clocks.

```python
from hypothesis import example, given, strategies as st

@given(st.lists(st.integers()))
@example([])
@example([1, 1])
def test_normalize_is_idempotent(xs):
    once = normalize(xs)
    assert normalize(once) == once
```

## Interpreting failures

When a property or stateful test shrinks a counterexample, classify it against
the documented contract (external spec, types, docstrings, existing tests)
before editing code:

- **Code bug:** input satisfies documented preconditions and violates a
  guaranteed invariant. Fix the code and keep the shrunk case via `@example`
  when it adds lasting clarity.
- **Over-broad strategy:** input violates a documented precondition. Narrow
  the strategy directly.
- **Wrong property:** assertion demands something the contract never promised.
  Fix the property.
- **Ambiguous spec:** edge behavior was never decided (e.g., lone UTF-16
  surrogates, NaN/denormals). Escalate to the maintainer; do not guess.

Do not use property testing for trivial getters, framework behavior, ordinary
wiring, or domains whose generator is harder to understand than the
implementation.

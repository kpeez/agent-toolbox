# Boundary substitutes and mocks

Mock at **true external boundaries** only:

- Paid or rate-limited third-party APIs (LLM providers, payment gateways,
  experiment trackers like W&B or MLflow)
- Remote clusters, job schedulers, and external object stores
- Model hubs and large pretrained weights — never download in a test
- Wall-clock time

Do not mock:

- Your own internal modules, helpers, parsers, state machines, transforms,
  datasets, or model wrappers
- The language runtime or core libraries (`torch`, `numpy`, standard library)
  — control randomness with explicit seeds or generators, not monkey-patching
- Anything cheap to run locally for real (temp directories, local SQLite,
  disposable Git repos, real subprocess CLIs)

## Substitute, do not mock

When a real dependency is too slow or large for tests, replace it with a
**small faithful substitute** that runs the real code path rather than a
`MagicMock`:

- **Storage and services:** an in-memory SQLite database, a disposable local
  Git bare remote, or a local loopback HTTP stub serving real wire payloads.
- **ML models and data:** the same architecture at toy scale (for example,
  2 layers, `d_model=32`, 4 synthetic frames on CPU). Real forward and
  backward passes run in milliseconds, so masking, dtype, and gradient bugs
  stay reachable — whereas a mocked model runs no tensor math.

Drive one **representative workflow** through the assembled public entry point
with real collaborators (or toy-scale substitutes). One end-to-end workflow
often guards more contracts than ten mocked unit tests; in ML, one short
overfit step on two synthetic samples with a tiny random-weight model catches
sign errors, schedule bugs, and dead gradients across the full loop.

Reserve mocks as the last resort for external boundaries with no faithful
local stand-in.

## Design for testability

- **Accept dependencies, do not hide them.** Inject the client, clock, or
  tracker as a normal production parameter so tests swap in a fake without
  monkey-patching. Production must use the same parameter; a flag or hook that
  only tests pass is a test-only seam — test at the real boundary instead.
- **Return results, do not only emit side effects.** A function that returns
  the computed payload or metrics is directly assertable; one that only writes
  to a hidden global or logger is not.
- **Prefer narrow typed ports over generic catch-all fetchers.** One method
  per operation keeps each test fake trivial and branch-free:

```python
# GOOD: each method is independently fakeable
class ModelHub(Protocol):
    def get_processor(self, model_id: str) -> Processor: ...
    def get_weights(self, model_id: str) -> Path: ...

# BAD: faking requires re-implementing the hub's routing
class ModelHub(Protocol):
    def fetch(self, path: str, **kwargs) -> Any: ...
```

If a boundary is hard to fake, fix the interface instead of building a more
elaborate mock.

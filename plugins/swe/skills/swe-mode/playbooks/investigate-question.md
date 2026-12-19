# investigate-question

Applies when: a read-only question with a cited answer, including "how does X work", "where should this live", and "why was this built this way".

You own a cited, empirically verified answer. This playbook is read-only and produces no code change or PR. When the answer leads to code work, hand back to the user or start a new task.

1-trace-the-code: Read the relevant code paths, configs, and runtime behavior that answer the question directly. Verify uncertain claims empirically instead of guessing.
2-trace-rationale: When the question asks "why", trace design rationale and regression history through git commits, PR discussions, and tracker records. (why)
3-synthesize-with-citations: Give a concise, cited answer (`path:line`, commit SHA, or command output). Mark every inference explicitly as an inference, and state what remains unknown. For architecture walkthroughs, organize clearly (e.g. overview, flow, ownership, gotchas); for choices between alternatives, include a recommendation and tradeoffs table.

Reply: a cited answer with inferences marked and unknowns named. For "are we sure?", give your real judgment with evidence and push back on a wrong premise. No PR.

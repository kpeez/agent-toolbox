# build-prototype

Applies when: a throwaway sketch to settle a design or behavioral decision, or an empirical fork you would otherwise ask the user about, by observation.

You own the design decision, not the code. The prototype is a throwaway instrument. Speed beats polish: do not plan or write production abstractions. The rigor is in picking the right design cheaply by observing real variants.

1-scope-the-decision: Name the one decision the prototype makes (layout, interaction, density, behavior, or timing). No decision means no prototype; build the feature directly instead.
2-gather-references: When the design space is open, search prior art, summarize themes, palettes, and layouts, and let the user pick directions. Skip when the direction is set.
3-build-throwaway: Build in `.agents/scratch/<branch-slug>/` ([agent scratch](../../../references/agent-scratch.md)), outside production source. Use the lightest stack or smallest script that exercises the question.
4-switch-between-variants: Put two or three competing variants behind one labeled switcher (buttons or keypress) so they can be compared side by side.
5-observe-on-surface: Screenshot and drive each visual variant (with the project's verification skill when one exists), or log the observed output and timing. The observation is the test.
6-recommend-direction: Present the alternatives, tradeoffs, and a recommendation, and hand the chosen direction to `codebase-design` or `build-feature`. (codebase-design)

Reply: the variants explored, the evidence (screenshots, observed output, or timing), tradeoffs, your recommendation, and the scratch path. State plainly that the prototype is throwaway. No PR.

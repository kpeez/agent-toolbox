# Plan page

A plan is one self-contained HTML page that the user reads, marks up, and
approves. Keep one file and one URL for the whole plan.

## Write the page

1. Make the folder `.agents/artifacts/<YYYY-MM-DD>-<slug>/`
   (`~/artifacts/personal/<repo>/` or `~/artifacts/work/<repo>/`) and copy
   `<plugin>/references/plan-template.html` into it as `plan.html`
   ([agent scratch](agent-scratch.md#record)). Put the provenance line in an
   HTML comment. Set `data-plan`, `<title>`, and
   the contents of `<main>`. Replace every example block. Leave the shell's CSS
   and script unchanged, so that marking up works the same in every plan.
2. State the proposal in the title. Then write one `<section>` per topic: one
   to three sentences, one visual, and directly below it the decision that this
   context supports. Omit a separate decisions section.
3. Give each decision two to four options, a recommendation with its reason and
   main cost, and a note field; "Not sure, let us discuss" is extra. Put
   `data-open` on every option that opens a new decision or needs the plan
   rewritten, so that the page withholds approval. Select nothing in advance. Ask only decisions
   that do not depend on an open one, about three to five per round.
4. Design visuals for this plan: HTML and CSS for flows, inline SVG when
   position matters, and a control when its input could change a decision. Load
   nothing from the network.
5. Fold logs, file lists, code, and rejected options into `<details>`. Keep
   risks, costs, irreversible steps, and unproven facts visible.
6. Render the page at 390 px and at desktop width, light and dark, when a
   headless browser is available. Fix sideways overflow and visible text under 11 px.
7. Publish it with the command the user's instructions name, else give the file
   path. Use a link that serves the file in place, so that each edit shows at
   the same URL. Reply with the link and at most three lines, then stop.

For work that spans pull requests, add one section per PR in landing order: its
dependencies, files edited, and the single change built. Every plan lists its
verification checks as check boxes.

## Revise the page

The user pastes one block that starts with `PLAN FEEDBACK: <slug>, round <n>`.

1. Compare the round with `data-round`. When the block is older, apply what
   still fits and ask again only for what changed.
2. Edit the same file. Move each settled decision to the settled list, with the
   rejected options in a `<details>`.
3. Apply each comment, and add `<p data-reply="<comment-id>">` beside the text
   it marked. The page shows a comment whenever its reply is missing, so keep
   earlier replies in later rounds.
4. Add the decisions that the answers opened. Give a changed question a new id.
   Keep a section's id while its subject stays the same, and never reuse it for
   another subject.
5. Raise `data-round` in the last edit. The open page then offers the new
   version.

## Approval

A block that starts with `PLAN APPROVED: <slug>, round <n>`, or a plain "go" in
chat, approves that round with its picks. Where a pick differs from the page
text, the pick wins. When the approved round is older than `data-round`, name what
changed since and ask again. `(no answer)`, partial feedback, and silence never
do. Approval starts the planned work only; deploys, deletion, force-pushes, and
outside messages keep their own approval rules.

Mark the page `Approved, round <n>`. During the work, tick each check box when
its check passes and add the evidence below it. A material change to the plan
needs a new round.

## Other state

[handoff](../skills/handoff/SKILL.md) writes resume state to the tracker issue
(or PR comment fallback). [log-decisions](../skills/log-decisions/SKILL.md)
keeps the append-only run trail at
`.agents/scratch/<branch-slug>/decisions.jsonl`.

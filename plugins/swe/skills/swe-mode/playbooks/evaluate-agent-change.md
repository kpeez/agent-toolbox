# evaluate-agent-change

Applies when: measure how a skill or prompt change affects agent behavior.

You own the experiment design. Plan, blind, run, synthesize. Scale the design to the change. Skip full evals for mechanical fixes, and run only the controls that can change the merge decision.

Blinding rules hold for every run. No directory, file, or prompt the candidate sees contains `eval`, `test`, `judge`, `experiment`, `rubric`, `score`, `compare`, `benchmark`, or `candidate`. The candidate prompt reads as an organic user request that states the goal, not the meta. Do not ask a candidate to list the skills, principles, or files it applied. Ask for design notes in general. Do not tell a candidate that other candidates exist. The judge may know it judges but sees outputs only by sanitized label, never by model name. When two variants are compared, one judge scores both sets in one pass on one scale, blind to which set each output came from. For pairwise judging, swap candidate order across two passes, count order flips as ties to cancel position bias, and check whether winners are simply longer.

1-frame-variant: State the variant under test and pair it against an unmodified control arm on identical task and model cells. Add a negative-control task when the edit could over-trigger on unrelated work. Run a minimal-subset or leave-one-out ablation on multi-part edits so dead clauses do not ride along. Define deterministic behavioral checks first, write a rubric of 3 to 6 concrete criteria only for subjective dimensions a judge must score, and hold both back from candidates.
2-preregister-criteria: Freeze the variants, tasks, deterministic checks, exclusion rule, and promote threshold before any run. (explain-the-number)
3-freeze-configuration: Record model, effort, CLI version, judge model, and catalog for each arm.
4-sanitize-environments: Give each candidate its own working directory with project-shaped names, the variant in place, and the context an organic task would have.
5-blind-the-candidate: Write organic prompts with no evaluation words, pilot the baseline once to rule out ceiling or floor effects, and send the same prompt per task and model cell.
6-run-all-arms: Run all arms in parallel in isolated directories. Run at least 2 independent trials per cell when variance could flip the verdict, and mark gaps inside noise inconclusive. (swarm)
7-blind-the-judge: Run deterministic checks first. When subjective criteria remain, run one judge from another model vendor with the subjective rubric and sanitized labels only, hiding arm identity, skill names, and router text. (swarm)
8-verify-chain-from-transcripts: Verify manipulation adherence and zero contamination from each candidate's transcript and output shape, never from self-report. Confirm treatment opened the variant and control never read sibling variants, git history, or other runs. Claude Code keeps transcripts in `~/.claude/projects/<project-slug>/*.jsonl` and Codex in `~/.codex/sessions/`. Never read transcripts of unrelated projects. Report intention-to-treat totals over all assigned runs before any per-protocol slice.
9-read-every-output: Read each output end to end and compare it to the judge's verdict. Disagreement means a biased model or an ambiguous rubric. Include blinded baseline and variant pairs when human-read prose or judgment matters.
10-report-with-spread: Report each metric with run count and interval, or `pass^k`. Small-n gates are harm gates only. (explain-the-number)

Reply: the variant, the deterministic checks and rubric, per-candidate notes, the judge's verdict if run, blinded pairs when prose or judgment matters, each metric with run count, interval, and pre-registered verdict, your synthesis, and whether to promote, trim, or reject the variant.

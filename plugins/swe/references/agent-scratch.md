# Agent scratch

Scratch holds temporary files such as a probe, a test log, a screenshot, a
PR-body draft, or a cloned upstream. Keep scratch files out of Git
history.

## Where files go

Each repository uses four gitignored entries under `.agents/`:

- `.agents/docs`: symlink to the project docs folder.
- `.agents/scratch/`: real folder for temporary probes, test logs,
  screenshots, PR-body drafts, and cloned upstreams.
- `.agents/artifacts`: symlink to `~/artifacts/personal/<repo>` or
  `~/artifacts/work/<repo>` for deliverables only.
- `.agents/runs`: symlink to `~/runs/<repo>` for checkpoints, MLflow DBs, and
  training runs.

Scratch details:

- **In a repository or worktree where Git ignores `.agents/scratch/`**: use
  `.agents/scratch/` at the checkout or worktree top level, in both the main
  checkout and linked `wt` worktrees. It is a real folder, never a link. Group
  files in `.agents/scratch/<branch-slug>/`, where `<branch-slug>` is the
  branch name with `/` replaced by `-` (`detached-<short-sha>` on a detached
  HEAD). In a linked worktree, `wt remove` deletes the worktree and its scratch
  together.
- **Outside a repository, or when Git does not ignore `.agents/scratch/`**: use
  the agent scratchpad folder, or make a temporary folder with `mktemp -d`.
- **A read-only reviewer or verifier** makes its own worktree
  (`wt switch --create <branch> --no-cd`) or uses `mktemp -d`, and writes
  nothing to the repository under review. It never clones the repository by
  hand into `~/agent-scratch/`.

Use `wt` for worktrees, never raw `git` worktree subcommands.

## Record

When a human will reopen, compare, or cite the deliverable after the task
(plans, reports, figures, metrics tables, and `.tar.zst` bundles), write it to
`.agents/artifacts/<YYYY-MM-DD>-<slug>/` (`~/artifacts/personal/<repo>/` or
`~/artifacts/work/<repo>/`), one folder per run. Outside a repository, use
`~/artifacts/personal/_misc/<YYYY-MM-DD>-<slug>/` (or `work/_misc/` for lab
deliverables). Put one provenance line in the folder that names the command,
the git SHA, or the session. Never put venvs, caches, Git clones, POSIX
symlinks, or model checkpoints in `~/artifacts/`; put training runs and
checkpoints in `.agents/runs/` (`~/runs/<repo>/`).

## Library

`~/gdrive/Documents/ai-artifacts/pages/`,
`~/gdrive/Documents/ai-artifacts/research/`, and
`~/gdrive/Documents/ai-artifacts/prompts/` hold files the user chooses to
promote. Write there only when the user asks.

## Make the folder

Confirm that Git ignores `.agents/scratch/` (from `.gitignore` or the user's
global `~/.config/git/ignore`), then create the branch scratch folder:

```sh
git check-ignore -q .agents/scratch && mkdir -p .agents/scratch/<branch-slug>
```

When `git check-ignore -q .agents/scratch` exits nonzero, use the agent
scratchpad or `mktemp -d` instead.

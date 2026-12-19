#!/usr/bin/env bash
# Read-only worktree prune audit. Classifies every git worktree by size, age,
# merge state, uncommitted work, remote and PR state, and the newest local
# agent session (Claude Code, Codex, or Antigravity) that touched it. Prints a
# table sorted by size with a suggested bucket. Never deletes anything;
# deletion stays a gated step in the clean-worktrees playbook.
#
# Usage: worktree_audit.sh [-b|--base <ref>] [repo-path]
#   repo-path defaults to the current repository.
#   -b sets the ref the MERGED column checks against (e.g. origin/integration).
#   Without it the base is origin/HEAD, then origin/main, then origin/master.
#   origin/HEAD is the remote's default branch, not always the branch PRs
#   merge into; pass -b when they differ.
#
# Buckets: hold-wip (tracked uncommitted edits), hold-open-pr (open or draft
# PR), verify-recent-chat (a session touched it in the last 4 days), safe
# (merged into the base, or its PR is closed or merged), review (none of
# these).
set -u

base=""
while [ $# -gt 0 ]; do
	case "$1" in
	-b|--base) [ $# -ge 2 ] || { echo "error: $1 needs a ref" >&2; exit 2; }; base="$2"; shift 2 ;;
	-h|--help) sed -n '2,/^set -u/p' "$0" | sed '$d; s/^# \{0,1\}//'; exit 0 ;;
	-*) echo "error: unknown option: $1" >&2; exit 2 ;;
	*) break ;;
	esac
done

repo="${1:-$(git rev-parse --show-toplevel 2>/dev/null)}"
[ -z "$repo" ] && { echo "error: not in a git repo; pass a repo path" >&2; exit 1; }
cd "$repo" || exit 1
git rev-parse --git-dir >/dev/null 2>&1 || { echo "error: not a git repo: $repo" >&2; exit 1; }

list_worktrees() {
	if command -v wt >/dev/null 2>&1 && command -v jq >/dev/null 2>&1; then
		wt list --minimal --format json 2>/dev/null | jq -r '.items[].worktree.path // empty' && return 0
	fi
	git worktree list --porcelain | awk '/^worktree /{sub(/^worktree /, ""); print}'
}

main_wt=$(git worktree list --porcelain | awk '/^worktree /{sub(/^worktree /, ""); print; exit}')

if [ -z "$base" ]; then
	for cand in "$(git symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null)" origin/main origin/master; do
		[ -n "$cand" ] && git rev-parse --verify --quiet "$cand^{commit}" >/dev/null && { base="$cand"; break; }
	done
	[ -z "$base" ] && { echo "error: no base ref (origin/HEAD, origin/main, origin/master all missing); pass -b <ref>" >&2; exit 1; }
	echo "warn: no -b given; MERGED checks against $base" >&2
fi

case "$base" in
origin/*) git fetch origin "+refs/heads/${base#origin/}:refs/remotes/$base" --quiet 2>/dev/null \
	|| echo "warn: could not fetch $base; MERGED may be stale" >&2 ;;
esac
git rev-parse --verify --quiet "$base^{commit}" >/dev/null 2>&1 || { echo "error: base ref not found: $base" >&2; exit 1; }

prs=$(mktemp)
trap 'rm -f "$prs"' EXIT
if command -v gh >/dev/null 2>&1; then
	gh pr list --author "@me" --state all --limit 1000 \
		--json number,state,isDraft,headRefName,headRefOid \
		--jq '.[] | "\(.headRefName)\t#\(.number)/\(if .isDraft and .state == "OPEN" then "draft" else (.state | ascii_downcase) end)\t\(.headRefOid)"' \
		> "$prs" 2>/dev/null || : > "$prs"
	[ -s "$prs" ] || echo "warn: gh returned no PRs; PR column is empty" >&2
else
	echo "warn: gh not found; PR column is empty" >&2
fi

claude_projects="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/projects"
codex_sessions="${CODEX_HOME:-$HOME/.codex}/sessions"
agy_brain="${ANTIGRAVITY_HOME:-$HOME/.gemini/antigravity}/brain"
slug() { printf '%s' "$1" | sed 's/[^A-Za-z0-9]/-/g'; }
main_sessions="$claude_projects/$(slug "$main_wt")"

mtime() { stat -c '%Y' "$1" 2>/dev/null || stat -f '%m' "$1" 2>/dev/null; }
day() { date -d "@$1" '+%Y-%m-%d' 2>/dev/null || date -r "$1" '+%Y-%m-%d' 2>/dev/null; }
search() {
	local dir="$1"; shift
	local args=()
	for p in "$@"; do args+=(-e "$p"); done
	if command -v rg >/dev/null 2>&1; then
		rg -l -F --glob '*.jsonl' "${args[@]}" "$dir" 2>/dev/null
	else
		grep -rlF --include='*.jsonl' "${args[@]}" "$dir" 2>/dev/null
	fi
}

sessions_naming_worktree() {
	local sessions_dir="$1" worktree="$2"
	search "$sessions_dir" "${worktree}/" "${worktree}\""
}

now=$(date +%s)

echo "# base: $base"
printf "SIZE\tAGE\tMERGED\tDIRTY\tREMOTE\tPR\tLAST_CHAT\tBUCKET\tWORKTREE\n"

list_worktrees | while IFS= read -r wt; do
	[ -z "$wt" ] && continue
	[ "$wt" = "$main_wt" ] && continue
	[ -d "$wt" ] || continue

	size=$(du -sh "$wt" 2>/dev/null | awk '{print $1}')
	[ -z "$size" ] && size="?"
	head=$(git -C "$wt" rev-parse HEAD 2>/dev/null)
	head_ts=$(git -C "$wt" log -1 --format='%ct' HEAD 2>/dev/null || echo 0)
	age=$([ "${head_ts:-0}" -gt 0 ] 2>/dev/null && echo "$(( (now - head_ts) / 86400 ))d" || echo "?")

	git merge-base --is-ancestor "$head" "$base" 2>/dev/null && is_ancestor_of_base=YES || is_ancestor_of_base=no

	porcelain=$(git -C "$wt" status --porcelain 2>/dev/null)
	if [ -z "$porcelain" ]; then dirty=clean
	elif printf '%s\n' "$porcelain" | grep -qv '^??'; then
		dirty="wip:$(printf '%s\n' "$porcelain" | grep -cv '^??')"
	else dirty="scratch:$(printf '%s\n' "$porcelain" | grep -c '^??')"; fi

	branch=$(git -C "$wt" symbolic-ref --quiet --short HEAD 2>/dev/null || echo "")
	if [ -z "$branch" ]; then remote=detached
	elif git -C "$wt" show-ref --verify --quiet "refs/remotes/origin/$branch"; then
		[ "$(git -C "$wt" rev-parse "origin/$branch" 2>/dev/null)" = "$head" ] \
			&& remote=pushed \
			|| remote="ahead$(git -C "$wt" rev-list --count "origin/$branch..HEAD" 2>/dev/null)"
	else remote=no-remote; fi

	pr="-"
	if [ -n "$branch" ]; then
		found=$(awk -F'\t' -v b="$branch" '$1 == b {print $2; exit}' "$prs")
		[ -n "$found" ] && pr="$found"
	fi

	last="-"; last_ts=0
	files=()
	wt_sessions="$claude_projects/$(slug "$wt")"
	if [ -d "$wt_sessions" ]; then
		while IFS= read -r f; do files+=("$f"); done < <(find "$wt_sessions" -maxdepth 1 -name '*.jsonl' -type f 2>/dev/null)
	fi
	if [ -d "$main_sessions" ]; then
		while IFS= read -r f; do files+=("$f"); done < <(sessions_naming_worktree "$main_sessions" "$wt")
	fi
	if [ -d "$codex_sessions" ]; then
		while IFS= read -r f; do files+=("$f"); done < <(sessions_naming_worktree "$codex_sessions" "$wt")
	fi
	if [ -d "$agy_brain" ]; then
		while IFS= read -r f; do files+=("$f"); done < <(sessions_naming_worktree "$agy_brain" "$wt")
	fi
	for f in ${files[@]+"${files[@]}"}; do
		ts=$(mtime "$f")
		[ -n "$ts" ] && [ "$ts" -gt "$last_ts" ] && last_ts=$ts
	done
	[ "$last_ts" -gt 0 ] && last=$(day "$last_ts")
	recent=$([ "$last_ts" -gt 0 ] && [ $(( (now - last_ts) / 86400 )) -le 4 ] && echo yes || echo no)

	case "$dirty" in wip:*) bucket=hold-wip ;; *)
		case "$pr" in */open|*/draft) bucket=hold-open-pr ;; *)
			if [ "$recent" = yes ]; then bucket=verify-recent-chat
			elif [ "$is_ancestor_of_base" = YES ] || [ "$pr" != "-" ]; then bucket=safe
			else bucket=review; fi ;;
		esac ;;
	esac

	printf "%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n" \
		"$size" "$age" "$is_ancestor_of_base" "$dirty" "$remote" "$pr" "$last" "$bucket" "$wt"
done | sort -t$'\t' -k1,1 -rh

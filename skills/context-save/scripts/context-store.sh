#!/usr/bin/env bash
# Single owner of where saved contexts live and how they are named and listed.
# Used by /context-save and /context-restore. Never writes to git or the network.
#
#   context-store.sh [-C DIR] state                      git state to summarise
#   context-store.sh [-C DIR] new                        title on stdin -> path for a new file
#   context-store.sh [-C DIR] list [--open] [--all] [--limit N]
#                                                       tab-separated rows, newest first
#
# --open keeps the newest save of each task, and only if that save is in-progress.
# Saves are append-only, so older saves of a finished task still say in-progress.
# list covers this worktree and branch; --all covers every worktree and branch.
# -C runs as if started in DIR. Hooks must pass the cwd from their stdin JSON:
# their own $PWD and $CLAUDE_PROJECT_DIR can point at a different worktree.
set -euo pipefail

STORE_SUBDIR=".context/checkpoints"

# Each worktree owns its store, so parallel tasks stay isolated. It also has to be
# local: Claude Code blocks isolated sessions from writing to the main checkout.
store_root() {
  git rev-parse --show-toplevel 2>/dev/null || pwd -P
}

all_roots() {
  store_root
  git worktree list --porcelain 2>/dev/null | sed -n 's/^worktree //p' || true
}

current_branch() {
  local b
  b=$(git branch --show-current 2>/dev/null || true)
  printf '%s\n' "${b:-none}"
}

# Read-only: contexts saved by the original gstack version of these skills.
legacy_dirs() {
  local root=$1 base="$HOME/.gstack/projects" url slug name common
  common=$(git -C "$root" rev-parse --path-format=absolute --git-common-dir 2>/dev/null || true)
  case "$common" in
    */.git) name=$(basename "$(dirname "$common")") ;;   # main checkout's name, from any worktree
    *) name=$(basename "$root") ;;
  esac
  url=$(git -C "$root" remote get-url origin 2>/dev/null || true)
  slug=$(printf '%s' "$url" | sed -E 's#/$##; s#\.git$##; s#^.*[:/]([^/:]+)/([^/]+)$#\1-\2#' | tr -cd 'A-Za-z0-9._-')
  if [ -n "$slug" ]; then
    printf '%s\n' "$base/$slug/checkpoints"
  fi
  if [ "$name" != "$slug" ]; then
    printf '%s\n' "$base/$name/checkpoints"
  fi
}

field() { # field <name> <file>: one frontmatter value
  awk -v key="$1:" '
    NR == 1 { if ($0 !~ /^---/) exit; next }
    /^---/ { exit }
    index($0, key) == 1 { v = substr($0, length(key) + 1); gsub(/^[ \t"]+|[ \t"\r]+$/, "", v); print v; exit }
  ' "$2"
}

cmd_state() {
  echo "BRANCH=$(current_branch)"
  local top
  top=$(git rev-parse --show-toplevel 2>/dev/null) || { echo "NOT_A_GIT_REPO"; return; }
  echo "=== STATUS ==="
  git -C "$top" status --short -- . ":(exclude)$STORE_SUBDIR"
  echo "=== DIFF STAT ==="
  git -C "$top" --no-pager diff --stat
  echo "=== STAGED DIFF STAT ==="
  git -C "$top" --no-pager diff --cached --stat
  echo "=== RECENT LOG ==="
  git -C "$top" --no-pager log --oneline -10 2>/dev/null || true
}

cmd_new() {
  local dir slug stem file n=2
  dir="$(store_root)/$STORE_SUBDIR"
  slug=$(tr '\n\t' '  ' | tr '[:upper:]' '[:lower:]' | tr -s ' ' '-' | tr -cd 'a-z0-9.-' | cut -c1-60 | sed -E 's/^[-.]+//; s/[-.]+$//')
  mkdir -p "$dir"
  stem="$dir/$(date +%Y%m%d-%H%M%S)-${slug:-untitled}"
  file="$stem.md"
  while [ -e "$file" ]; do file="$stem-$n.md"; n=$((n + 1)); done
  echo "BRANCH=$(current_branch)"
  echo "TIMESTAMP=$(date +%Y-%m-%dT%H:%M:%S%z)"
  echo "TASK=${slug:-untitled}"
  echo "FILE=$file"
}

cmd_list() {
  local all=0 open=0 limit=0 root here n=0 name file branch status day title task seen="|" tasks="|"
  while [ $# -gt 0 ]; do
    case "$1" in
      --all) all=1 ;;
      --open) open=1 ;;
      --limit) shift; limit=${1:?--limit needs a number} ;;
      *) echo "unknown option: $1" >&2; return 2 ;;
    esac
    shift
  done
  root=$(store_root)
  here=$(current_branch)
  # Filename prefix is the canonical order; mtime drifts across copies.
  while IFS=$'\t' read -r name file; do
    [ -n "$file" ] || continue
    branch=$(field branch "$file")
    if [ "$all" -eq 0 ] && [ "$branch" != "$here" ]; then continue; fi
    # A committed context is checked out in several worktrees; list it once.
    case "$seen" in *"|$name:$branch|"*) continue ;; esac
    seen="$seen$name:$branch|"
    status=$(field status "$file")
    case "$status" in
      complete|completed) status=completed ;;
      *) status=in-progress ;;
    esac
    day="${name:0:4}-${name:4:2}-${name:6:2}"
    title=$(printf '%s' "${name%.md}" | sed -E 's/^[0-9]{8}-([0-9]{6}-)?//')
    if [ "$open" -eq 1 ]; then
      task=$(field task "$file")
      task="$branch:${task:-$title}"
      case "$tasks" in *"|$task|"*) continue ;; esac
      tasks="$tasks$task|"
      if [ "$status" = completed ]; then continue; fi
    fi
    n=$((n + 1))
    printf '%s\t%s\t%s\t%s\t%s\t%s\n' "$n" "$day" "$title" "${branch:-unknown}" "$status" "$file"
    if [ "$limit" -gt 0 ] && [ "$n" -ge "$limit" ]; then break; fi
  done < <(
    {
      if [ "$all" -eq 1 ]; then all_roots; else printf '%s\n' "$root"; fi | sed "s#\$#/$STORE_SUBDIR#"
      legacy_dirs "$root"
    } | while IFS= read -r dir; do
      [ -d "$dir" ] || continue
      find "$dir" -maxdepth 1 -type f -name '*.md' | while IFS= read -r f; do
        printf '%s\t%s\n' "$(basename "$f")" "$f"
      done
    done | LC_ALL=C sort -r
  )
  if [ "$n" -eq 0 ]; then echo "NO_CHECKPOINTS"; fi
}

if [ "${1:-}" = "-C" ]; then
  cd "${2:?-C needs a directory}"
  shift 2
fi

case "${1:-}" in
  state) cmd_state ;;
  new) cmd_new ;;
  list) shift; cmd_list "$@" ;;
  *) echo "usage: context-store.sh [-C DIR] state | new | list [--open] [--all] [--limit N]" >&2; exit 2 ;;
esac

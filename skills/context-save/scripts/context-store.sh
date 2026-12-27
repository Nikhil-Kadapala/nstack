#!/usr/bin/env bash
# Single owner of where saved contexts live and how they are named and listed.
# Used by /context-save and /context-restore. Never writes to git or the network.
#
#   context-store.sh [-C DIR] state                      git state to summarise
#   context-store.sh [-C DIR] save                       context on stdin -> a new file
#   context-store.sh [-C DIR] list [--open] [--all] [--limit N]
#                                                       tab-separated rows, newest first
#
# --open keeps the newest save of each task, and only if that save is in-progress.
# Saves are append-only, so older saves of a finished task still say in-progress.
# list covers this branch; --all covers every branch of this repo.
# -C runs as if started in DIR. Hooks must pass the cwd from their stdin JSON:
# their own $PWD and $CLAUDE_PROJECT_DIR can point at a different worktree.
set -euo pipefail

# ~/.nstack/contexts/<owner>/<repo>/<branch>/<save>.md, shared by every worktree of a repo, so
# removing a worktree loses nothing. Folder names are for people: the branch inside a file decides.
HOME_STORE="${HOME:-/nonexistent}/.nstack/contexts"

# In the worktree. Used when an agent's sandbox refuses the home folder, as Codex's does by
# default, and by older versions for every save. The next save that reaches home copies these over.
STORE_SUBDIR=".context/checkpoints"

store_root() {
  git rev-parse --show-toplevel 2>/dev/null || pwd -P
}

all_roots() {
  {
    store_root
    git worktree list --porcelain 2>/dev/null | sed -n 's/^worktree //p' || true
  } | awk '!seen[$0]++'
}

# This repo's folders in the home store. Saves go to the first. The second is where they went
# before the repo had a remote.
home_dirs() {
  local url path common name
  url=$(git remote get-url origin 2>/dev/null || true)
  case "$url" in
    file://*) path= ;;
    *://*) path=$(printf '%s' "$url" | sed -E 's#^[^:]+://[^/]*/*##') ;;      # drops any user, token and port
    /* | .*) path= ;;
    *:*) path=$(printf '%s' "$url" | sed -E 's#^[^:]*:/*##') ;;               # git@host:owner/repo
    *) path= ;;                                                               # a folder, not an identity
  esac
  path=$(printf '%s' "$path" | tr '[:upper:]' '[:lower:]' | tr -cd 'a-z0-9._/-' |
    sed -E 's#/+$##; s#\.git$##; s#//+#/#g; s#(^|/)\.+#\1#g; s#^/+##; s#/+$##')
  if [ -n "$path" ]; then printf '%s\n' "$HOME_STORE/$path"; fi
  common=$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null || pwd -P)
  case "$common" in
    */.git) name=$(basename "$(dirname "$common")") ;;   # main checkout's name, from any worktree
    *) name=$(basename "$common") ;;
  esac
  printf '%s\n' "$HOME_STORE/_local/$(folder_name "$name")-$(printf '%s' "$common" | cksum | cut -d' ' -f1)"
}

folder_name() { # any text -> one safe folder name
  local name
  name=$(printf '%s' "$1" | tr '/ ' '--' | tr -cd 'A-Za-z0-9._-' | sed -E 's/^[-.]+//')
  printf '%s\n' "${name:-unnamed}"
}

branch_folder() { # branch_folder <branch> [worktree]
  if [ "$1" = none ] && [ -n "${2:-}" ]; then
    folder_name "detached-$(basename "$2")"
  else
    folder_name "$1"
  fi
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

# write_new <dir> <stem> <command...>: the command's output in a new file, whose path is printed.
# Fails if the folder isn't writable. Claiming the name first keeps parallel saves apart.
write_new() {
  local dir=$1 stem=$2 file n=2
  shift 2
  mkdir -p "$dir" 2>/dev/null || return 1
  file="$dir/$stem.md"
  until (set -C; : >"$file") 2>/dev/null; do
    [ -e "$file" ] || return 1
    file="$dir/$stem-$n.md"
    n=$((n + 1))
  done
  if ! "$@" >"$file" 2>/dev/null; then
    rm -f "$file"
    return 1
  fi
  printf '%s\n' "$file"
}

# The context on stdin, with the fields this script owns put in place of any it came with.
stamp() { # stamp <task> <branch> <worktree> <timestamp>
  TASK=$1 BRANCH=$2 WORKTREE=$3 TIMESTAMP=$4 awk '
    function own() {
      print "---"
      print "schema: 2"
      print "task: " ENVIRON["TASK"]
      print "branch: " ENVIRON["BRANCH"]
      if (ENVIRON["WORKTREE"] != "") print "worktree: " ENVIRON["WORKTREE"]
      print "timestamp: " ENVIRON["TIMESTAMP"]
    }
    NR == 1 {
      own()
      if ($0 ~ /^---[ \t\r]*$/) { header = 1; next }
      print "status: in-progress\n---\n"
    }
    header && /^---[ \t\r]*$/ { header = 0 }
    header && /^(schema|task|branch|worktree|timestamp):/ { next }
    { print }
  '
}

stamped() { printf '%s\n' "$CONTENT" | stamp "$@"; }

# Copy saves left in this repo's worktrees to the home store. Prints how many were new.
copy_home() { # copy_home <repo folder>
  local root file branch dir stem old known count=0
  while IFS= read -r root; do
    for file in "$root/$STORE_SUBDIR"/*.md; do
      [ -f "$file" ] || continue
      branch=$(rows "$file" | cut -d "$SEP" -f 3)
      dir="$1/$(branch_folder "${branch:-unknown}" "$root")"
      stem=$(basename "$file" .md)
      known=0
      for old in "$dir/$stem"*.md; do
        if cmp -s "$file" "$old"; then known=1; break; fi
      done
      if [ "$known" -eq 0 ] && write_new "$dir" "$stem" cat "$file" >/dev/null; then count=$((count + 1)); fi
    done
  done < <(all_roots)
  printf '%s\n' "$count"
}

cmd_save() {
  local title slug stem task branch root worktree= home file copied
  CONTENT=$(cat)
  if [ -z "${CONTENT//[[:space:]]/}" ]; then echo "nothing to save: pass the context on stdin" >&2; return 2; fi
  title=$(printf '%s\n' "$CONTENT" | awk '!found && sub(/^## Working on:[ \t]*/, "") { print; found = 1 }')
  slug=$(printf '%s' "$title" | tr '\t\r' '  ' | tr '[:upper:]' '[:lower:]' | tr -s ' ' '-' | tr -cd 'a-z0-9.-' | cut -c1-60 | sed -E 's/^[-.]+//; s/[-.]+$//')
  slug=${slug:-untitled}
  stem="$(date +%Y%m%d-%H%M%S)-$slug"
  task=$(printf '%s\n' "$CONTENT" | rows - | cut -d "$SEP" -f 5)
  # Unique, so a task keeps its identity when it is resumed on another branch.
  task=${task:-$slug-${stem:0:15}-$(printf '%04x' "$RANDOM")}
  branch=$(current_branch)
  root=$(store_root)
  if [ "$branch" = none ]; then worktree=$root; fi   # nothing else tells detached worktrees apart
  home=$(home_dirs | sed -n 1p)
  set -- "$task" "$branch" "$worktree" "$(date +%Y-%m-%dT%H:%M:%S%z)"

  if file=$(umask 077; write_new "$home/$(branch_folder "$branch" "$root")" "$stem" stamped "$@"); then
    copied=$(umask 077; copy_home "$home")
    echo "STORE=home"
    if [ "$copied" -gt 0 ]; then echo "COPIED=$copied"; fi
  elif file=$(write_new "$root/$STORE_SUBDIR" "$stem" stamped "$@"); then
    echo "STORE=worktree"
    echo "WARNING=$HOME_STORE is not writable from here, so this save is lost if the worktree is removed"
  else
    echo "could not write to $home or $root/$STORE_SUBDIR" >&2
    return 1
  fi
  echo "BRANCH=$branch"
  echo "TASK=$task"
  echo "FILE=$file"
}

# One row per file: name, path, branch, status, task, worktree, schema.
SEP=$'\037'   # not a tab: read would merge the tabs around an empty field
rows() {
  awk -v OFS="$SEP" '
    function flush() {
      if (file == "") return
      name = file
      sub(/.*\//, "", name)
      print name, file, v["branch"], v["status"], v["task"], v["worktree"], v["schema"]
    }
    FNR == 1 {
      flush()
      file = FILENAME == "" ? "-" : FILENAME
      split("", v)
      header = /^---/
      next
    }
    !header { next }
    /^---/ { header = 0; next }
    match($0, /^[a-z_]+:/) {
      key = substr($0, 1, RLENGTH - 1)
      value = substr($0, RLENGTH + 1)
      gsub(/^[ \t"]+|[ \t"\r]+$/, "", value)
      gsub(/\t/, " ", value)
      if (!(key in v)) v[key] = value
    }
    END { flush() }
  ' "$@"
}

all_saves() { # every saved context of this repo, wherever it is, home store first
  home_dirs | while IFS= read -r dir; do
    if [ -d "$dir" ]; then find "$dir" -mindepth 2 -maxdepth 2 -type f -name '*.md'; fi
  done
  { all_roots | sed "s#\$#/$STORE_SUBDIR#"; legacy_dirs "$(store_root)"; } | while IFS= read -r dir; do
    if [ -d "$dir" ]; then find "$dir" -maxdepth 1 -type f -name '*.md'; fi
  done
}

cmd_list() {
  local all=0 open=0 limit=0 root here n=0 name file branch status task worktree schema day title seen="|" tasks="|"
  local files=()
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
  while IFS= read -r file; do files+=("$file"); done < <(all_saves)
  if [ "${#files[@]}" -eq 0 ]; then echo "NO_CHECKPOINTS"; return; fi
  # Filename prefix is the canonical order; mtime drifts across copies. The sort is stable, so of
  # two copies the home one stays first and is the one listed: the other can go with its worktree.
  while IFS=$SEP read -r name file branch status task worktree schema; do
    [ -n "$file" ] || continue
    # A save can be in the home store and in several worktrees; list it once.
    case "$seen" in *"|$name:$branch:$task:$worktree|"*) continue ;; esac
    seen="$seen$name:$branch:$task:$worktree|"
    case "$status" in
      complete|completed) status=completed ;;
      *) status=in-progress ;;
    esac
    day="${name:0:4}-${name:4:2}-${name:6:2}"
    title=${name%.md}
    if [[ $title =~ ^[0-9]{8}-([0-9]{6}-)?(.*)$ ]]; then title=${BASH_REMATCH[2]}; fi
    # Before schema 2, a task was only unique within its branch.
    case "$schema" in ''|1) task="$branch:${task:-$title}" ;; esac
    if [ "$open" -eq 1 ]; then
      # Before the branch filter: a newer save on another branch moves or finishes the task.
      case "$tasks" in *"|$task|"*) continue ;; esac
      tasks="$tasks$task|"
      if [ "$status" = completed ]; then continue; fi
    fi
    if [ "$all" -eq 0 ]; then
      if [ "$branch" != "$here" ]; then continue; fi
      if [ "$here" = none ]; then
        # Older saves don't name their worktree, but the folder they are in does.
        case "$worktree:$file" in
          "$root:"* | ":$root/"* | ":$HOME_STORE/"*"/$(branch_folder none "$root")/"*) ;;
          *) continue ;;
        esac
      fi
    fi
    n=$((n + 1))
    printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$n" "$day" "$title" "${branch:-unknown}" "$status" "$file" "$task"
    if [ "$limit" -gt 0 ] && [ "$n" -ge "$limit" ]; then break; fi
  done < <(rows "${files[@]}" | LC_ALL=C sort -s -t "$SEP" -k 1,1r)
  if [ "$n" -eq 0 ]; then echo "NO_CHECKPOINTS"; fi
}

if [ "${1:-}" = "-C" ]; then
  cd "${2:?-C needs a directory}"
  shift 2
fi

case "${1:-}" in
  state) cmd_state ;;
  save) cmd_save ;;
  list) shift; cmd_list "$@" ;;
  *) echo "usage: context-store.sh [-C DIR] state | save | list [--open] [--all] [--limit N]" >&2; exit 2 ;;
esac

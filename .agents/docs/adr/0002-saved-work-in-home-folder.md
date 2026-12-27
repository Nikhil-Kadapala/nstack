---
type: ADR
title: Keep saved work in the home folder
description: Saves go to `~/.nstack/contexts/`, with the worktree as a fallback, so removing a worktree doesn't lose them.
---

# Keep saved work in the home folder

`context-save` used to write to `.context/checkpoints/` in each worktree. Committing those exposes private notes in a public repo, and gitignoring them lets `git worktree remove` delete them without a warning. Saves now go to `~/.nstack/contexts/<owner>/<repo>/<branch>/`, shared by all of a repo's worktrees. When the home folder isn't writable, a save goes to the worktree, and the next one that reaches home copies it over.

## Considered Options

- **Home folder only:** simpler, but Codex's default sandbox refuses it, and the hook asks for a save just before compaction, when a failed save loses the most.
- **Save in the worktree and copy to home every time:** always leaves two copies, one of them in the repo.
- **The shared `.git` folder:** needs no repo naming, but is lost with the clone, and Codex's sandbox refuses it too.

## Consequences

- Restoring in a new worktree means resuming on another branch, so a task's ID is unique across the repo and not only within its branch.
- The repo is identified by its `origin` remote. Changing that URL starts a new folder, and the old one has to be renamed by hand.
- Cloud sessions lose the home folder with the machine, so saves there don't last.

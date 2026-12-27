---
name: context-save
description: Save working context (git state, decisions, remaining work) so a later session can resume it. Use when the user asks to save progress or their work, or to list saved contexts.
allowed-tools:
  - Bash
  - Read
---

# Save Working Context

Write a **handoff**: notes complete enough that a session with none of this conversation can continue the work. The matching reader is `/context-restore`.

This skill only writes the context file. Leave code, the git index, and earlier saved contexts as they are.

`scripts/context-store.sh`, relative to this skill's folder, owns where contexts live and how they are named. Run it from inside the user's project.

- `/context-save [title]`: follow **Save**.
- `/context-save list [--open] [--all]`: follow **List**.
- `/context-save resume` or `restore`: point the user to `/context-restore`.

## Save

1. **Gather state.** Run `bash <skill-dir>/scripts/context-store.sh state`.

2. **Draft the handoff** from that state plus the whole conversation, following [CONTEXT-FORMAT.md](CONTEXT-FORMAT.md). Use the user's title, or infer one of 3-6 words; ask only if the work gives you nothing to infer from. The draft is done when it accounts for every decision made, every unfinished item, and every approach that failed. Refer to credentials by name, never by value: the file is plain text, and may land in the repo.

3. **Save it.** Pass the whole draft on stdin, in a quoted heredoc so the shell never interprets it. The script names and writes the file:

   ```bash
   bash <skill-dir>/scripts/context-store.sh save <<'NSTACK_CONTEXT'
   ---
   status: in-progress
   ...
   NSTACK_CONTEXT
   ```

   It prints `FILE`, `BRANCH` and `TASK`. Remember `TASK`: a later save of the same work needs it.

4. **Confirm** with the title, status, branch, file path, and modified-file count, and mention `/context-restore`. If it printed `STORE=worktree`, also pass on the warning: the save is in the worktree, and is lost if the worktree is removed before a later save copies it to the home folder. For Codex, the setting that allows the home folder is in the nstack README.

## List

Run `bash <skill-dir>/scripts/context-store.sh list` for the current branch, or add `--all` for every branch of this repo if the user passed it. Add `--open` when they want only unfinished tasks. Columns are number, date, title, branch, status, path, task.

Show the rows as a table without the path and task, and include the branch only with `--all`. On `NO_CHECKPOINTS`, say there are none, and suggest `--all` if you ran without it.

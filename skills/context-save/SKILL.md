---
name: context-save
description: Save working context (git state, decisions, remaining work) so a later session can resume it. Use when the user asks to save progress or their work, or to list saved contexts.
allowed-tools:
  - Bash
  - Read
  - Write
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

2. **Draft the handoff** from that state plus the whole conversation. Use the user's title, or infer one of 3-6 words; ask only if the work gives you nothing to infer from. The draft is done when it accounts for every decision made, every unfinished item, and every approach that failed. Refer to credentials by name, never by value: the file sits in the repo and may be committed.

3. **Get the path.** Pass the title on stdin, in a quoted heredoc so the shell never interprets it:

   ```bash
   bash <skill-dir>/scripts/context-store.sh new <<'TITLE'
   auth refactor
   TITLE
   ```

4. **Write the file** to the exact `FILE` path printed, following [CONTEXT-FORMAT.md](CONTEXT-FORMAT.md).

5. **Confirm** with the title, status, branch, file path, and modified-file count, and mention `/context-restore`.

## List

Run `bash <skill-dir>/scripts/context-store.sh list` for the current worktree and branch, or add `--all` for every worktree and branch if the user passed it. Add `--open` when they want only unfinished tasks. Columns are number, date, title, branch, status, path.

Show the rows as a table without the path, and include the branch only with `--all`. On `NO_CHECKPOINTS`, say there are none, and suggest `--all` if you ran without it.

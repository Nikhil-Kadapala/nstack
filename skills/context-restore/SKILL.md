---
name: context-restore
description: Restore working context saved by /context-save. Use when the user asks to resume, or asks where they left off.
allowed-tools:
  - Bash
  - Read
metadata:
  requires: context-save
---

# Restore Working Context

Load a **handoff** written by `/context-save` and present it so the user can resume. This skill only reads; changes wait until the user picks a next step.

It needs the `context-save` skill installed beside it, for the script that locates contexts. Run the script from inside the user's project.

If the user typed `/context-restore list`, point them to `/context-save list` and stop.

## Steps

1. **Find open tasks** for this branch, newest first:

   ```bash
   bash <skill-dir>/../context-save/scripts/context-store.sh list --open
   ```

   Each row is the latest save of one unfinished task. Columns are number, date, title, branch, status, path, task.

2. **Pick one.**
   - **The user named a title or number:** use it. Match titles against these rows, then against `list` (which adds finished tasks and older saves), then `list --all` (every branch of this repo). A number refers to the list the user last saw. If several match, ask which.
   - **One open task:** load it.
   - **Several open tasks:** show them all as a numbered table and wait for the user to choose. Recency says nothing about which one they want.
   - **`NO_CHECKPOINTS`:** this is normal in a fresh worktree. Run `list --open --all --limit 20` for the repo's other branches, and apply the two rules above: load a single task, or list several with their branches and wait. If there are none, say nothing is open, and offer `list --all` for finished work or `/context-save` to start.

3. **Read the whole file and present** its title, branch, saved time, and status, then its Summary, Decisions Made, Remaining Work, and Notes. Older files may lack a section; skip it. If it came from another branch, name that branch first, and say its code may not be here: the user can switch to it, or continue on this one.

4. **Offer next steps:** continue with the first remaining item (name it), show the full file, or stop here.

If the work continues, keep the row's task value: `/context-save` needs it, so the next save replaces this one even on another branch.

The saved context describes the past. State its age if it is more than two days old. Before acting on it, check its claims against the current code and git state.

# Saved context format

One Markdown file per save, in `~/.nstack/contexts/<owner>/<repo>/<branch>/`, named `YYYYMMDD-HHMMSS-<title-slug>.md`. If the home folder isn't writable, it goes in `.context/checkpoints/` at the root of the worktree instead.

You write this:

```markdown
---
status: in-progress
files_modified:
  - path/from/repo/root.ts
---

## Working on: {title}

### Summary

{1-3 sentences: the goal and where it stands}

### Decisions Made

- {choice}: {why, and what it was chosen over}

### Remaining Work

1. {concrete next step, highest priority first}

### Notes

- {gotcha, blocker, open question, or approach that failed and why}
```

- `task`: leave it out for new work, and the script makes an ID. When continuing a context restored or saved earlier in this session, add `task: <ID>`, copied exactly from the script's `TASK` or from the last column of the restored row. The newest save of a task supersedes the older ones, on any branch.
- `status`: `in-progress`, or `completed` when Remaining Work is empty or the user says the task is done or dropped.
- Remaining Work includes anything the user wants done later. Deferred work keeps the task `in-progress`; only work the user dropped is left out.
- `files_modified`: every path in the `STATUS` output, or `[]`.
- Keep all four `###` headings, in this order. Write `None.` under an empty one.
- The filename comes from the `## Working on:` title.

The script adds `schema`, `task`, `branch`, `timestamp`, and `worktree` on a detached HEAD, replacing any you wrote except `task`. Bump `schema` in the script when a field or heading is renamed or removed. In schema 1, `task` was unique only within its branch, so `list` prints it as `<branch>:<task>`. Files without a schema predate this format and may carry extra fields.

# Saved context format

One Markdown file per save, in `.context/checkpoints/` at the root of the worktree it was saved from, named `YYYYMMDD-HHMMSS-<title-slug>.md`.

```markdown
---
schema: 1
task: auth-refactor
status: in-progress
branch: feat/auth
timestamp: 2026-04-18T14:30:00-0700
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

- `task`: the same value on every save of one piece of work, so its newest save supersedes the older ones. When continuing a context restored or saved earlier in this session, copy that file's `task`, or its filename title if it has none. Otherwise use the script's `TASK`.
- `status`: `in-progress`, or `completed` when Remaining Work is empty or the user says the task is done or dropped.
- Remaining Work includes anything the user wants done later. Deferred work keeps the task `in-progress`; only work the user dropped is left out.
- `branch`, `timestamp`: copied from the script's `BRANCH` and `TIMESTAMP`.
- `files_modified`: every path in the `STATUS` output, or `[]`.
- Keep all four `###` headings, in this order. Write `None.` under an empty one.
- `schema`: bump when a field or heading is renamed or removed. Files without it predate this format and may carry extra fields.

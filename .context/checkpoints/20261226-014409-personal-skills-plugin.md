---
schema: 1
task: personal-skills-plugin
status: in-progress
branch: main
timestamp: 2026-12-26T01:44:09-0500
files_modified:
  - .DS_Store
  - context-restore/
  - context-save/
  - domain-modeling/
  - grill-with-docs/
  - grilling/
  - improve-codebase-architecture/
  - plan-eng-review/
---

## Working on: personal skills plugin

### Summary

Turn this repo into Nikhil's personal skill set, then ship it as one plugin: a terminal command like `init-skills` finds the local repo and installs every skill and hook into all his coding agents. `context-save`, `context-restore` and the context-usage hook (Claude Code, Codex) are written and tested. The plugin layout was tested in a temporary copy only; the repo has not been restructured. Nothing is committed and the hook is not installed.

### Decisions Made

- User: scripts written from now on must fit the `init-skills` plugin, to avoid a big refactor later.
- User: saving before compaction is a must; build the usage-threshold hook for Claude Code and Codex first. Chosen over a background agent on git commit/push, which misses manual commits and lacks the conversation's reasoning.
- User: contexts live inside each repo; with several open tasks, restore asks instead of assuming the latest.
- User: background subagent deferred; learned memories should later update automatically, with a summary.
- Each worktree has its own `.context/checkpoints/`: Claude Code blocks isolated worktree sessions from writing to the main checkout. Saves are append-only; the newest save per branch and `task` decides whether it is open.
- `.context/` is not gitignored: ignored files don't count as work, so worktree cleanup can delete them. Don't commit it to public repos.
- Hook runs on Stop and PostToolUse, because long tasks can compact before stopping. It prompts at 70% of the compaction point, then every further 25%. Claude's point is assumed to be 200K because hooks aren't told it, and the user's sessions compacted anywhere from 212K to 468K.
- Deferred work keeps a task `in-progress` (rule added to CONTEXT-FORMAT.md after a live Codex run wrongly marked one `completed`).

### Remaining Work

1. Get the user's answers on: restructuring now, the plugin name, and which agents come first.
2. Proposed, not approved: move skill folders to `skills/`, and hooks to a root `hooks/` with one config per agent. Add root `plugin.json` (Agent Plugins standard, Codex hooks under `extensions.com.openai`), `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `.agents/plugins/marketplace.json`.
3. When moving the hook: `SKILL` in `context_usage_hook.py` assumes the hook sits inside `context-save/`, so point it at `skills/context-save/SKILL.md`. Move its tests too.
4. Replace `context-save/hooks/install.py` with `init-skills`, calling each agent's own plugin installer. Until then, avoid installing via `install.py`: with the plugin as well, the hook would be registered twice.
5. Verify plugin hooks actually fire in the Codex CLI. Docs say plugin hooks are for plugins installed manually in Codex desktop; only installation was tested.
6. See Claude write a real save, after the user logs in again (`claude`, then `/login`).
7. Remove gstack telemetry and dependencies from `plan-eng-review` (58 matching lines).
8. Later adapters: Cursor, OpenCode, Pi. Later ideas: staleness check at session start and turn end, "mark this done?" prompt, reload after compaction, learned-memory format that outlasts a worktree, background subagent.
9. Commit once the user approves, staging files by name.

### Notes

- Plugin test: Claude found all 7 skills and both hooks; Codex installed the same folder. Claude reads a local plugin in place, so edits apply next session. Codex copies it, so rerun `codex plugin add <name>@<marketplace>` after edits; that refreshed it without a version change.
- Codex sets `CLAUDE_PLUGIN_ROOT` too, so both hook configs can use that variable.
- Cursor needs `.cursor-plugin/plugin.json` for hooks and a real copy in `~/.cursor/plugins/local`; it skips symlinks pointing outside that folder. OpenCode and Cursor read `~/.agents/skills`. Pi installs a local folder with `pi install <path>`; its hooks need a TypeScript extension.
- Plugin skills are namespaced in Claude Code (`/<plugin>:context-save`), so a short plugin name matters.
- `context-restore` calls `../context-save/scripts/context-store.sh`, so the two must stay side by side.
- Hook tests: `python3 -m unittest discover -s context-save/hooks` (10 pass). In Claude, usage read at Stop can lag one reply.
- The working Codex is `/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex`. `~/.local/bin/codex` is broken and the nvm one (0.132.0) is too old for the configured model.
- `~/.claude/settings.json` has a Stop hook pointing at a missing gstack script; left alone.
- Original gstack versions of both context skills are in `~/.gstack/skill-originals`.

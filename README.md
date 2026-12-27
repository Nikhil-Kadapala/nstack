# skills

Personal skills and hooks for coding agents, packaged as one plugin named `nstack`.

## Use it in a repo

Add this to `~/.zshrc`, with the path to your copy of this repo:

```bash
alias init-skills='npx --yes "$HOME/gitrepos/skills"'
```

Then, in any git repo:

```bash
init-skills                  # choose skills from a list; run again to change or refresh
init-skills --skills a,b     # skip the list; "all" takes every skill
init-skills --force          # also replace files that were edited there, or were there before
init-skills --remove         # take it all out again
```

It needs Node 22.18 or later, which runs the TypeScript directly, so there is no build step.
The context-save hook comes with the `context-save` skill, and needs `python3`.

| It creates | What for |
|---|---|
| `.agents/skills`, `.agents/hooks` | The only copy of the files. Cursor and OpenCode read `.agents/skills` directly |
| `.claude/skills`, `.codex/skills` | Links to `.agents/skills`. If the folder already exists, each skill is linked inside it |
| `.claude-plugin/`, `.codex-plugin/` | Plugin manifests. Codex uses its one to name skills `nstack:<skill>`; Claude Code only reads its one with `claude --plugin-dir .` |
| `.claude/settings.json`, `.codex/hooks.json` | The context-save hook, merged with what's there |

- **Claude Code:** accept the trust prompt. Skills are named `/<skill>`.
- **Codex:** trust the project, then trust the hook once in `/hooks`.
- **Cursor, OpenCode:** skills only. The hook has no adapter for them yet.

Commit the installed files if you want them in other worktrees and clones.

## Layout

| Path | What it holds |
|---|---|
| `skills/<name>/` | One folder per skill. New ones appear in the list automatically. If a skill calls others, name them in its `SKILL.md` under `metadata.requires` and they are added with it |
| `hooks/` | Hook scripts. `hooks.json` is for loading this repo itself as a Claude Code plugin |
| `plugin.json`, `.claude-plugin/plugin.json` | This repo's own manifests. Keep them matching; `init-skills` builds the installed ones from `plugin.json` |
| `bin/init-skills.ts`, `bin/pick.ts` | The installer and its checklist |
| `tests/` | `npm install` once, then `npm test` (type check and tests) |

# nstack

Personal skills and hooks for coding agents, packaged as one plugin named `nstack`.

## Use it in a repo

Add this to `~/.zshrc`, with the path to your copy of this repo:

```bash
alias init-skills='npx --yes "$HOME/gitrepos/nstack"'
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
| `AGENTS.md`, `CLAUDE.md` | A marked section that points agents to the docs and the chosen skills. The rest of the file is yours |
| `.agents/docs/index.md` | The start of the repo's own docs, with the `agent-docs` skill. `init-skills` never changes or removes docs after that |

- **Claude Code:** accept the trust prompt. Skills are named `/<skill>`.
- **Codex:** trust the project, then trust the hook once in `/hooks`.
- **Cursor, OpenCode:** skills only. The hook has no adapter for them yet.

Commit the installed files if you want them in other worktrees and clones.

`CLAUDE.md` normally just imports `AGENTS.md`. If both files already have their own content and `CLAUDE.md` doesn't import the other, each gets the section.

## Agent docs

Each repo keeps its docs for agents in `.agents/docs/`, in a small subset of the [Open Knowledge Format](https://github.com/open-knowledge-format/open-knowledge-format/blob/main/SPEC.md):

| File | Written by |
|---|---|
| `index.md`, `architecture.md`, other topics | `agent-docs`, which also defines the format |
| `glossary.md`, `adr/` | `domain-modeling`. A replaced ADR is kept and marked `deprecated` |

`improve-codebase-architecture` and `plan-eng-review` read them. Docs for people stay in the repo's `docs/`, and saved work stays in `.context/checkpoints/`.

Codex keeps `.agents/` read-only by default, so it asks for approval each time it updates a doc. To allow the docs folder and nothing else in there, add this to `~/.codex/config.toml`. It has no effect if you set `sandbox_mode` or pass `--sandbox` ([details](https://developers.openai.com/codex/permissions)):

```toml
default_permissions = "nstack"   # at the top of the file, above any [section]

[permissions.nstack]
extends = ":workspace"

[permissions.nstack.filesystem.":workspace_roots"]
".agents/docs" = "write"
```

## Open Knowledge Format

The `okf` skill covers OKF folders anywhere else. Its instructions are ours; its field reference, templates, upgrade steps and validator are unchanged copies from the [official repo](https://github.com/open-knowledge-format/open-knowledge-format) (Apache 2.0). The validator needs PyYAML.

```bash
npm run okf:check     # has the format or the official skill changed since our copy?
npm run okf:update    # copy the new files, then review them with git diff
```

`npm test` fails if a copied file was edited, or if `okf` and `agent-docs` name different OKF versions.

## Layout

| Path | What it holds |
|---|---|
| `skills/<name>/` | One folder per skill. New ones appear in the list automatically. If a skill calls others, name them in its `SKILL.md` under `metadata.requires` and they are added with it |
| `hooks/` | Hook scripts. `hooks.json` is for loading this repo itself as a Claude Code plugin |
| `plugin.json`, `.claude-plugin/plugin.json` | This repo's own manifests. Keep them matching; `init-skills` builds the installed ones from `plugin.json` |
| `templates/` | The `AGENTS.md` section and the starter docs index. A line that starts with `{{skill}}` is used only when that skill is chosen, so add one for each new skill |
| `bin/init-skills.ts`, `bin/pick.ts` | The installer and its checklist |
| `scripts/` | Tools for working on this repo. They aren't installed anywhere |
| `tests/` | `npm install` once, then `npm test` (type check and tests) |

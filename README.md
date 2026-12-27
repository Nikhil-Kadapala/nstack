# nstack

My skills and hooks for coding agents. `nstack-init` builds a plugin from the ones a repo needs.

## Use it in a repo

Add this to `~/.zshrc`, with the path to your copy of this repo:

```bash
alias nstack-init='npx --yes "$HOME/gitrepos/nstack"'
```

Then, in any git repo:

```bash
nstack-init                  # choose skills from a list; run again to change or refresh
nstack-init --skills a,b     # skip the list and take exactly these; "all" takes every skill
nstack-init --force          # also replace files that were edited there, or were there before
nstack-init --remove         # take it all out again
```

The list starts with `context-save`, `context-restore` and `plan-eng-review` ticked. After that it starts with what the repo has.

It needs Node 22.18 or later, which runs the TypeScript directly, so there is no build step.
The context-save hook comes with the `context-save` skill, and needs `python3`.

| It creates | What for |
|---|---|
| `.agents/` | The plugin: `.claude-plugin/plugin.json`, `skills/` and `hooks/`. Cursor and OpenCode read `.agents/skills` directly |
| `.claude/skills/nstack` | A link to `.agents`. Claude Code loads a plugin it finds here, so no marketplace is needed |
| `.codex/skills`, `.codex/hooks.json` | A link to `.agents/skills`, and the context-save hook for Codex, merged with what's there |
| `AGENTS.md`, `CLAUDE.md` | A marked section that points agents to the docs and the chosen skills. The rest of the file is yours |
| `.agents/docs/index.md` | The start of the repo's own docs, with the `agent-docs` skill. `nstack-init` never changes or removes docs after that |

- **Claude Code:** start it in the repo's top folder and accept the trust prompt. In a subfolder the plugin doesn't load. `/plugin` shows `nstack`, and skills are named `/nstack:<skill>`.
- **Codex:** trust the project, then trust the hook once in `/hooks`. Skills are named `nstack:<skill>`. Codex reads them from the repo, so `nstack` isn't in its plugin list.
- **Cursor, OpenCode:** skills only. The hook has no adapter for them yet.

Any other skills you keep in `.agents/skills` become part of the plugin too.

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
| `hooks/` | The hook script, and the `hooks.json` that Claude Code reads from the plugin |
| `plugin.json`, `.claude-plugin/plugin.json` | This repo's own manifests. Keep them matching; `nstack-init` installs a copy of the second one |
| `templates/` | The `AGENTS.md` section and the starter docs index. A line that starts with `{{skill}}` is used only when that skill is chosen, so add one for each new skill |
| `bin/nstack-init.ts`, `bin/pick.ts` | The installer and its checklist |
| `scripts/` | Tools for working on this repo. They aren't installed anywhere |
| `tests/` | `npm install` once, then `npm test` (type check and tests) |

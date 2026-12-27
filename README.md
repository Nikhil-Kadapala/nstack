# nstack

My skills and hooks for coding agents. The `nstack` command builds a plugin from the ones a repo needs.

## Install

```bash
git clone https://github.com/Nikhil-Kadapala/nstack.git ~/gitrepos/nstack
npm install -g ~/gitrepos/nstack
```

This links the `nstack` command to the clone, so keep the clone. `nstack update` pulls into it, with no reinstall. With nvm, install once per Node version.

Installing straight from GitHub (`npm install -g github:...`) doesn't work: Node won't run TypeScript from a copy inside `node_modules`.

## Use it in a repo

Anywhere in a git repo:

```bash
nstack init      # choose the skills this repo needs; run again to change them
nstack add       # choose from the skills it doesn't have yet
nstack remove    # choose from the skills it has
nstack update    # get the latest nstack, then refresh this repo's skills
```

`init` starts with `context-save`, `context-restore` and `plan-eng-review` ticked. After that it starts with what the repo has.

Your choices are saved in `nstack.json`. Commit it, and `nstack init --yes` installs the same skills in a new worktree or clone. You can also edit it by hand: `nstack update` then adds and removes skills to match.

To skip the list, name the skills (`nstack add okf grilling`) or pass `--all`. `--force` also replaces files that were edited there, or were there before. `--yes` answers every question, and makes `init` take the skills that are already ticked.

- Skills that others need are added with them. Removing one also removes the skills that need it.
- Removing every skill takes nstack out of the repo. The docs in `.agents/docs/` stay.
- `update` pulls new commits into your copy of this repo, after showing them. It stops if your copy has commits of its own that GitHub doesn't, and new ones to get. Run it in each repo that uses nstack to refresh its skills.

It needs Node 22.18 or later, which runs the TypeScript directly, so there is no build step.
The context-save hook comes with the `context-save` skill, and needs `python3`.

| It creates | What for |
|---|---|
| `nstack.json` | The skills this repo uses |
| `.agents/` | The plugin: `.claude-plugin/plugin.json`, `skills/` and `hooks/`. Cursor and OpenCode read `.agents/skills` directly |
| `.claude/skills/nstack` | A link to `.agents`. Claude Code loads a plugin it finds here, so no marketplace is needed |
| `.codex/skills`, `.codex/hooks.json` | A link to `.agents/skills`, and the context-save hook for Codex, merged with what's there |
| `AGENTS.md`, `CLAUDE.md` | A marked section that points agents to the docs and the chosen skills. The rest of the file is yours |
| `.agents/docs/index.md` | The start of the repo's own docs, with the `agent-docs` skill. `nstack` never changes or removes docs after that |

- **Claude Code:** start it in the repo's top folder and accept the trust prompt. In a subfolder the plugin doesn't load. `/plugin` shows `nstack`, and skills are named `/nstack:<skill>`.
- **Codex:** trust the project, then trust the hook once in `/hooks`. Skills are named `nstack:<skill>`. Codex reads them from the repo, so `nstack` isn't in its plugin list.
- **Cursor, OpenCode:** skills only. The hook has no adapter for them yet.

Any other skills you keep in `.agents/skills` become part of the plugin too.

Always commit `nstack.json`. Commit the other installed files too if you want them in other worktrees and clones without running `nstack init --yes` there.

`CLAUDE.md` normally just imports `AGENTS.md`. If both files already have their own content and `CLAUDE.md` doesn't import the other, each gets the section.

## Agent docs

Each repo keeps its docs for agents in `.agents/docs/`, in a small subset of the [Open Knowledge Format](https://github.com/open-knowledge-format/open-knowledge-format/blob/main/SPEC.md):

| File | Written by |
|---|---|
| `index.md`, `architecture.md`, other topics | `agent-docs`, which also defines the format |
| `glossary.md`, `adr/` | `domain-modeling`. A replaced ADR is kept and marked `deprecated` |

`improve-codebase-architecture` and `plan-eng-review` read them. Docs for people stay in the repo's `docs/`, and saved work goes to your home folder (below).

## Saved work

`context-save` writes to `~/.nstack/contexts/<owner>/<repo>/<branch>/`, named after the `origin` remote. Every worktree of a repo shares it, so removing a worktree loses nothing, and `context-restore` in a new one finds open work from the others. nstack never deletes from it, including on `nstack remove`.

If an agent isn't allowed to write there, the save goes to `.context/checkpoints/` in the worktree, with a warning. The next save that reaches the home folder copies those over, along with any made by older versions. Until then, removing the worktree can delete them. Add `.context/` to `.gitignore` in a public repo.

## Codex permissions

By default, Codex can't write to your home folder, and asks for approval each time it updates a doc in `.agents/`. To allow saved work and the docs folder, and nothing else, run `mkdir -p -m 700 ~/.nstack/contexts`, because Codex skips a folder that doesn't exist yet. Then add this to `~/.codex/config.toml`. It has no effect if you set `sandbox_mode` or pass `--sandbox` ([details](https://developers.openai.com/codex/permissions)):

```toml
default_permissions = "nstack"   # at the top of the file, above any [section]

[permissions.nstack]
extends = ":workspace"

[permissions.nstack.filesystem]
"~/.nstack/contexts" = "write"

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
| `plugin.json`, `.claude-plugin/plugin.json` | This repo's own manifests. Keep them matching; `nstack` installs a copy of the second one |
| `templates/` | The `AGENTS.md` section and the starter docs index. A line that starts with `{{skill}}` is used only when that skill is chosen, so add one for each new skill |
| `bin/nstack.ts` | The commands |
| `src/install.ts`, `src/ui.ts` | Installing into a repo, and the banner, lists and questions. No packages are needed to run them |
| `scripts/` | Tools for working on this repo. They aren't installed anywhere |
| `tests/` | `npm install` once, then `npm test` (type check and tests) |

## Credits

Most of these skills started as someone else's work. Thank you to the authors:

| Source | Skills here | What changed |
|---|---|---|
| [gstack](https://github.com/garrytan/gstack) by Garry Tan (MIT) | `context-save`, `context-restore`, `plan-eng-review` | Telemetry, update checks and gstack's own scripts are gone. The two context skills are rewritten, and save inside the repo |
| [skills](https://github.com/mattpocock/skills) by Matt Pocock (MIT) | `codebase-design`, `domain-modeling`, `grill-with-docs`, `grilling`, `improve-codebase-architecture` | Mostly his text. The glossary and ADRs live in `.agents/docs/` |
| [Open Knowledge Format](https://github.com/open-knowledge-format/open-knowledge-format) (Apache 2.0) | `okf`, and the format that `agent-docs` uses | `okf` has its own instructions, around unchanged files from the official `okf-generate` skill |

The look of the CLI is modeled on [skills.sh](https://skills.sh).

## License

[MIT](LICENSE), except the files copied from OKF in `skills/okf/`, which stay under [Apache 2.0](skills/okf/LICENSE.md). Each skill adapted from another project keeps that project's license in its folder, so it goes along when the skill is installed in a repo. When you add a skill from elsewhere, copy its license in too, and add it to the table above.

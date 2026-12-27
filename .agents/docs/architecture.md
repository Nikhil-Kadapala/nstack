---
type: Architecture
title: How nstack installs skills into a repo
description: The path from `nstack <command>` to the files in a target repo, and what each source folder owns.
---

# How nstack installs skills into a repo

nstack is a collection of skills and hooks for coding agents, plus a CLI that copies a chosen
subset of them into another git repo as an agent plugin. It runs from a git clone linked with
`npm install -g`, so there is no build step and no runtime dependency: Node 22.18 executes the
TypeScript directly. `README.md` is the user-facing documentation.

## Parts

| Part | Where | Responsible for |
|---|---|---|
| Commands | `bin/nstack.ts` | Argument parsing, the four commands, and everything the user is told |
| Installer | `src/install.ts` | Reading skills, resolving dependencies, and writing the target repo. Prints nothing |
| Terminal UI | `src/ui.ts` | Banner, checklist, yes/no prompts, spinner. No knowledge of skills |
| Skills | `skills/<name>/` | One folder per skill, each with a `SKILL.md`. The installable payload |
| Hook | `hooks/` | `context_usage_hook.py` and the `hooks.json` Claude Code reads from the plugin |
| Templates | `templates/` | The `AGENTS.md` section, and the starter `.agents/docs/index.md` |
| Manifests | `plugin.json`, `.claude-plugin/plugin.json` | This repo's own plugin identity; the second is copied into targets |
| Repo tools | `scripts/okf-upstream.ts` | Comparing `skills/okf` against the official OKF repo. Not installed anywhere |
| Tests | `tests/` | Python `unittest` over the CLI, the hook, `check-docs.py` and the OKF copies |

Skills are discovered, not registered: `readSkills` in `src/install.ts` lists `skills/`, and reads
`description` and `metadata.requires` out of each `SKILL.md` header with regexes.

## Main flows

### Choosing and installing skills (`init`, `add`, `remove`)

1. `bin/nstack.ts` parses the command and flags, then `targetRepo()` finds the surrounding git
   repo and refuses to run inside the nstack clone itself.
2. `openRepo()` in `src/install.ts` reads `.agents/.nstack.json` — the record of what a previous
   run installed, as path → sha256 and link → target. The installed skill names are recovered from
   the `.agents/skills/<name>/SKILL.md` keys. No record means nstack is not set up there yet.
   It also reads `nstack.json`, the committed list of skills the repo wants, which wins over what
   is installed.
3. `choose()` takes the names from the command line, or `--all`, or shows `pick()` from
   `src/ui.ts`. `init` starts ticked at `DEFAULTS`, or at what the repo already wants, and `--yes` accepts that.
4. `withRequired()` (or `withDependents()` for `remove`) closes the selection over
   `metadata.requires`, carrying a reason for each skill that was pulled in.
5. `apply()` writes the repo (below).
6. `report()` prints a diff of before and after, and `nextSteps()` prints the one-time setup each
   agent needs.

### What `apply()` writes

`apply(root, names, old, force)` makes the repo hold exactly `names`. It validates everything
before it writes anything, and every `stop()` says "Nothing was changed."

1. `newFiles()` collects every file of the chosen skills under `.agents/skills/`, the hook under
   `.agents/hooks/` if `context-save` is among them, and a copy of `.claude-plugin/plugin.json`.
2. `wantedLinks()` picks the symlinks: `.claude/skills/nstack` → `.agents`, and `.codex/skills` →
   `.agents/skills` (or one link per skill, if `.codex/skills` is already a real folder).
3. Checks: no symlink stands where a folder or a settings file should be, no existing link belongs
   to someone else, and no file to be replaced or deleted differs from the recorded hash. A
   differing file is a conflict, and only `--force` gets past it.
4. `mergedHooks()` rewrites `.codex/hooks.json` (and cleans `.claude/settings.json`, where older
   versions put the hook): it strips every entry mentioning `context_usage_hook.py`, adds the
   Codex ones back if the skill is chosen, and deletes the file if nothing is left.
5. `newInstructions()` replaces the `<!-- nstack:start -->`…`<!-- nstack:end -->` section of
   `AGENTS.md` and `CLAUDE.md` from `templates/AGENTS.md`, keeping the rest of each file.
   `CLAUDE.md` normally gets `@AGENTS.md` instead of a second copy of the section.
6. Only then: files are written, files from the old record that are no longer wanted are deleted
   along with the folders that leaves empty, links are made, settings and instruction files are
   written, `.agents/docs/index.md` is seeded from `templates/docs-index.md` if absent, and `nstack.json` is
   updated if the choice changed, and the new record is written to `.agents/.nstack.json`.

With an empty `names`, the same code removes everything nstack added, including the record.
`.agents/docs/` is never touched after it is seeded — the docs belong to the target repo.

### Updating (`update`)

[ADR 0001](adr/0001-update-from-git-clone.md) says why this is a git pull and not an npm package.

1. `update()` runs git against `SOURCE`, the nstack clone: fetch, then compare `HEAD` with the
   upstream branch. It stops if the clone is both ahead and behind.
2. After `git merge --ff-only`, the process still has the old code loaded, so it re-execs itself
   as the hidden `refresh` command.
3. `refresh()` calls `outdated()` to list which installed skills and files differ from the running
   version, asks, and calls `apply()` with the skills in `nstack.json` re-closed over `requires`.

### The context-save hook

Claude Code loads `hooks/hooks.json` through the plugin; Codex gets the equivalent entries merged
into `.codex/hooks.json`. On `Stop` and `PostToolUse`, `hooks/context_usage_hook.py` estimates how
full the context is, and at 70% of the compaction point — and every further 25% — prints a prompt
telling the agent to read the `context-save` skill and save. Any failure exits 0 with no output,
so a broken hook never interrupts the agent. In Codex, the `Stop` prompt is sent as a `block`
decision on purpose, so the agent keeps going long enough to save.
`skills/context-save/scripts/context-store.sh` is the only thing that
decides where saves live and that writes them: `~/.nstack/contexts/`, by repo and branch, or
`.context/checkpoints/` in the worktree when the home folder isn't writable.
[ADR 0002](adr/0002-saved-work-in-home-folder.md) says why.

## Rules that must hold

- **Edit the source, not the install.** We run nstack on nstack, so every skill exists twice here.
  `skills/`, `hooks/` and `templates/` are the source; `.agents/` (except `.agents/docs/`),
  `.claude/skills/nstack` and `.codex/` are the installed copy, gitignored and refreshed by
  `nstack update`. An edited copy is a conflict: nstack stops and keeps the edit unless
  `--force` is used, and the change never reaches the source.
- **Nothing is written until every check passes.** Keep validation in `apply()` ahead of the first
  write, and keep reporting out of `src/install.ts`.
- **The record is the consent model.** A file whose content matches neither the record nor what we
  are about to write is the user's, and is never replaced without `--force`.
- **`nstack.json` is the choice, `.agents/.nstack.json` is the record.** The first is the user's to
  edit and commit. An empty list means no skills, not a missing choice. A skill listed there that this version of nstack doesn't have stays listed, with
  a warning, because it may come from a newer version.
- **A new skill needs a `{{skill}}` line in `templates/AGENTS.md`**, or agents in the target repo
  are never told it exists. Skills it calls go in its own `metadata.requires`.
- **`plugin.json` and `.claude-plugin/plugin.json` must stay in step.** Targets get a copy of the
  second one.
- **Files copied from the OKF repo stay unchanged.** `npm test` fails if one was edited, or if
  `skills/okf` and `skills/agent-docs` name different OKF versions.
- **Never commit `.context/`.** This repo is public, and saves can hold private notes, so the folder
  is gitignored here. Removing a worktree deletes ignored files without a warning, so copy any save
  you still need first.
- Run `npm test` (type check plus the Python tests) before committing.

## Where to make common changes

- **Add a skill:** create `skills/<name>/SKILL.md` with a `description`, add a `{{<name>}}` line to
  `templates/AGENTS.md`, and list any skills it calls under `metadata.requires`. If it came from
  elsewhere, copy its license into the folder and add a row under Credits in `README.md`.
- **Change what a target repo gets:** `newFiles()`, `wantedLinks()` or `apply()` in
  `src/install.ts`, plus `tests/test_cli.py`.
- **Add a command or flag:** `bin/nstack.ts` — `HELP`, the `commands` map, and `parseArgs`.
- **Change the hook's timing or prompt:** `hooks/context_usage_hook.py` and
  `tests/test_context_usage_hook.py`.
- **Try a change before releasing it:** run `node <this worktree>/bin/nstack.ts init` in a scratch
  repo. The globally installed `nstack` runs from the main clone, not from a worktree.

# nstack

Skills and hooks for coding agents, and the `nstack` CLI that installs them in a repo. `README.md` covers usage and layout.

We use nstack to build nstack, so each installed skill is here twice:

- `skills/`, `hooks/` and `templates/` are the source. Make every change there.
- `.agents/` (except `.agents/docs/`), `.claude/skills/nstack` and `.codex/` are the released version, installed by `nstack init` and ignored by git. Never edit them. They change when a release reaches `main` and `nstack update` runs.

To try a change before release, run `node <this worktree>/bin/nstack.ts init` in a scratch repo. Work in a worktree, not in the main clone: the installed `nstack` command runs from that one.

A new skill also needs a `{{skill}}` line in `templates/AGENTS.md`, and any skills it calls listed under `metadata.requires`. If it came from elsewhere, include its license and a row under Credits in `README.md`.

## Shipping a change

**Never push to `main`.** `nstack update` installs whatever is there in every repo that uses nstack.

1. Branch from `origin/main` in a worktree. In a new worktree, run `npm install` and `nstack init --yes` first.
2. Run `npm test`, commit, and push the branch.
3. Open a pull request into `main`. GitHub runs the tests on it.
4. Leave the merge to the user, unless they ask you to do it.

<!-- nstack:start (nstack replaces this section; write your own notes outside it) -->
## Agent docs and skills

Before you plan or change code you don't already know, read `.agents/docs/index.md`. It lists this repo's architecture, glossary and decisions; open the ones your task touches. Search tools skip `.agents/` by default, so these docs won't appear in results.

If your change makes one of those docs wrong, update it in the same change with the `agent-docs` skill.

Skills are in `.agents/skills/`, and may be listed as `nstack:<name>`. Use the one that fits:

- `agent-docs`: write or update the docs above
- `domain-modeling`: settle what a term means, or record a decision that is hard to reverse
- `plan-eng-review`: review a plan before coding starts
- `context-save`: save progress before stopping, or before the context is compacted
- `context-restore`: pick up saved work
<!-- nstack:end -->

---
name: agent-docs
description: Write and maintain a repo's agent docs in `.agents/docs/`, starting with its architecture. Use when asked to document a repo or its architecture, when a change makes one of those docs wrong, or when another skill adds a file there.
---

# Agent Docs

`.agents/docs/` tells an agent new to this repo what it can't learn quickly from the code: how the parts fit together, what the words mean, and why things are the way they are. [FORMAT.md](FORMAT.md) defines the folder, the file headers and the index. Read it before writing any file there.

The code is the source of truth for what the system does. Write only what you confirmed in the code or the user told you.

If writing to `.agents/docs/` is refused, as in Codex's default sandbox, prepare every edit first and then ask for approval to write them together. Keep the docs in this folder either way.

Pick the branch that matches:

- `architecture.md` is missing: **Write the architecture**.
- A doc no longer matches the code: **Update**.
- A term or a decision needs recording: use the `domain-modeling` skill if it's available. It owns `glossary.md` and `adr/`.
- Anything else worth keeping: **Add a doc**.

Every branch ends with **Finish**.

## Write the architecture

1. **Read what exists**: the README, instruction files, any existing docs, the manifests and the entry points. Existing docs may be out of date, so check their claims against the code.
2. **Trace the main flows.** Follow each important path from its entry point to its effect, such as a request, a command or a job. This is done when you can name the file at every step.
3. **Write `architecture.md`** from the template in [FORMAT.md](FORMAT.md). Aim for under 150 lines. Point to a file or folder instead of repeating what it says.
4. **Ask about the gaps.** List what the code couldn't tell you, usually the reasons behind a choice, and ask the user in one round. Leave out whatever stays unknown.

## Update

1. Find the affected docs. Start with the index, then run `rg --hidden <name> .agents/docs` for each file, module or term that changed.
2. Edit the statements that are now wrong, and delete what no longer applies. Describe the system as it is now; git keeps the history.
3. If the change reversed a recorded decision, that ADR needs replacing: use the `domain-modeling` skill if it's available.

## Add a doc

Add one only when it meets both conditions:

- An agent would get something wrong without it, or spend a long time finding it out.
- It has no better home. A subsystem gets its own doc once it outgrows its part of `architecture.md`.

If the repo already has a doc on the topic elsewhere, link to that one from the index and leave the file where it is. Docs for the people who use the software belong in the repo's own `docs/`.

## Finish

1. Update `index.md` for every doc you added, renamed, deprecated or re-described.
2. Run `python3 <skill-dir>/scripts/check-docs.py` from inside the repo and fix what it reports, until it prints `OK`. It checks headers, links and the index, not whether the text is true.
3. Tell the user which docs changed, and anything you couldn't confirm.

---
okf_version: "0.3"
title: "nstack agent docs"
description: Architecture, terms and decisions for this repo.
---

# Start here

* [How nstack installs skills into a repo](architecture.md) - The path from `nstack <command>` to the files in a target repo, and what each source folder owns.

# Decisions

* [Update from a git clone, not npm](adr/0001-update-from-git-clone.md) - nstack is installed by linking a git clone, and `nstack update` pulls into it, because we aren't publishing to npm for now.
* [Keep saved work in the home folder](adr/0002-saved-work-in-home-folder.md) - Saves go to `~/.nstack/contexts/`, with the worktree as a fallback, so removing a worktree doesn't lose them.

# Elsewhere in this repo

* [README](../../README.md) - How to install and use the `nstack` command, written for people.

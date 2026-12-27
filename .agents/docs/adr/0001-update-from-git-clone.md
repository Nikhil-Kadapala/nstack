---
type: ADR
title: Update from a git clone, not npm
description: nstack is installed by linking a git clone, and `nstack update` pulls into it, because we aren't publishing to npm for now.
---

# Update from a git clone, not npm

nstack is a private, personal toolset, so we install it with `npm install -g <clone>` and `nstack update` fast-forwards that clone. We aren't publishing to npm for now: Node won't run TypeScript from inside `node_modules`, so a package would need a compile step that the clone doesn't.

## Considered Options

- **Publish to npm:** needs the compile step, a public or paid private package, and a scoped name, because someone else owns `nstack`. Worth reopening if other people start using nstack.
- **`npm install -g github:...`:** copies the files into `node_modules`, so it fails for the same TypeScript reason.

## Consequences

- Whatever is checked out in the linked clone is live in every repo, so changes to nstack are made in a worktree.
- Moving or deleting the clone breaks the command.

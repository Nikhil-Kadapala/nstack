---
name: okf
description: Write, check or upgrade files in the Open Knowledge Format (OKF), which is Markdown with a YAML header. Use when a folder's `index.md` has `okf_version`, when the user asks for OKF or a knowledge bundle, or when writing code that generates one. For `.agents/docs/`, use `agent-docs` instead.
---

# Open Knowledge Format

An OKF **bundle** is a folder of Markdown files, and each file with a `type` in its YAML header is a **concept**. This skill covers OKF 0.3.

Pick the branch that matches:

- New or changed files: **Write**, then **Check**.
- Only checking a bundle: **Check**, and report what it finds without editing.
- Moving a bundle to 0.3: **Upgrade**, then **Check**.
- Code that generates a bundle: apply **Write** to what the code produces, and run **Check** on real output.

## Write

1. **Learn the bundle's own rules.** Read its root `index.md` and two or three concepts, plus any instructions the repo has for it. Reuse its `type` names, tags and folders. For a new bundle, agree with the user on what it covers and who reads it.

2. **Choose the fields.** In an existing bundle, give a new file the same header keys as the files beside it, with true values for this one. For `generated`, that is your own tool and model, and the current UTC time. In a new bundle, give every concept `type`, `title` and a one-sentence `description`, and add others only when you have the real value and a reader will use it:

   | Add | When |
   |---|---|
   | `resource` | The concept describes one thing with its own address, such as a table, an API or a paper |
   | `tags` | Readers filter across folders |
   | `sources`, with footnotes | A reader may need to check where a claim came from |
   | `generated` | An agent or a program maintains the text and readers judge how far to trust it |
   | `verified` | A person or a process confirmed the content, and told you to record it |
   | `stale_after` | The content has a known review date |
   | `status`, `superseded_by` | The concept is unfinished, retired or replaced |

   [references/frontmatter.md](references/frontmatter.md) gives the exact form of each. Read it before using any field in this table. [references/templates.md](references/templates.md) has a starting point for each kind of file.

3. **Write one concept per file**, from sources you have read. Leave out what you can't support, and tell the user. When you edit a file, keep the header keys and text you weren't asked to change.

4. **Link.** Links in the body are relative to the file. Paths in the header start with `/`, which means the bundle root.

5. **Update the indexes.** Add each new or renamed concept to its folder's `index.md` as `* [Title](path.md) - description`. Only the root `index.md` has a header, with `okf_version: "0.3"`, `title` and `description`.

To retire or move a concept, keep the old file with `status: deprecated`, and set `superseded_by` to the new one.

A value with one approved way to compute it, such as revenue, can be an Attested Computation. Follow [references/attested-computations.md](references/attested-computations.md), and copy the approved query exactly.

## Check

Run `python3 <skill-dir>/scripts/validate.py <bundle>`. If PyYAML is missing, use `uv run --no-project --with pyyaml python <skill-dir>/scripts/validate.py <bundle>`.

Fix every error, and each warning about a file you wrote. For a warning that was there before, fix only its form, such as an unquoted value. If fixing it would remove or change what the text says, leave it and tell the user: a broken link, for example, may point to a page someone still means to write. A link from the bundle to another part of the repo always warns, even when it works.

The script checks form, not whether the text is true.

## Upgrade

Upgrade only when the user asks. Otherwise, tell them the bundle's version and keep writing in it.

Follow [references/migration.md](references/migration.md), one version at a time. Before changing files, check whether any code reads or writes the bundle, because it has to change too.

---

`references/` and `scripts/` are copied unchanged from the official [`okf-generate`](https://github.com/open-knowledge-format/open-knowledge-format/tree/main/skills/okf-generate) skill, under the Apache 2.0 license in [LICENSE.md](LICENSE.md). Where they name `okf-generate`, they mean this skill. `upstream.json` records the exact version.

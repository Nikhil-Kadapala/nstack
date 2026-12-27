# Agent Docs Format

A small subset of the [Open Knowledge Format](https://github.com/open-knowledge-format/open-knowledge-format/blob/main/SPEC.md) (OKF) 0.3: Markdown files with a short YAML header.

## Layout

```
.agents/docs/
├── index.md                 lists every doc
├── architecture.md          how the system works now
├── glossary.md              what the project's words mean
├── adr/0001-<slug>.md       why a hard-to-reverse choice was made
└── <topic>.md               anything else that earns a place
```

Create files when there is something to put in them. Use lowercase names with hyphens.

## Header

Every doc except `index.md` starts with:

```yaml
---
type: Architecture
title: How orders are processed
description: The path from checkout to shipment, and what each service owns.
---
```

- `type`: `Architecture`, `Glossary`, `ADR` or `Guide`.
- `description`: one sentence that lets an agent decide whether to open the file.
- `status`: leave it out for a current doc. Use `draft` for an unfinished one, and `deprecated` for one kept only for its history.
- `superseded_by`: on a deprecated doc that has a replacement, the path to it from this file's folder, such as `0007-new-approach.md`.

Keep each value on one line, and quote it if it contains `: ` or ` #`. Keep any other keys you find in a header.

## Links

Use normal Markdown links, relative to the file they're in. Write source files as code, with the path from the repo root: `src/orders/intake.ts`. Leave out line numbers, which go stale.

## index.md

```md
---
okf_version: "0.3"
title: Acme shop agent docs
description: Architecture, terms and decisions for the Acme shop repo.
---

# Start here

* [How orders are processed](architecture.md) - The path from checkout to shipment, and what each service owns.
* [Glossary](glossary.md) - What the project's words mean.

# Decisions

* [Postgres for the write model](adr/0002-postgres-write-model.md) - Why orders are stored in Postgres and not as events.

# Replaced decisions

* [Event-sourced orders](adr/0001-event-sourced-orders.md) - Replaced by 0002.

# Elsewhere in this repo

* [API reference](../../docs/api.md) - Public endpoints, written for API users.
```

Repeat each doc's `title` and `description`. Leave out sections with nothing in them.

## architecture.md

```md
---
type: Architecture
title: {What the system is}
description: {One sentence}
---

# {Title}

{What the system does and for whom, in two or three sentences.}

## Parts

| Part | Where | Responsible for |
|---|---|---|

## Main flows

{One numbered list per important path, from entry point to effect, naming the file at each step.}

## Rules that must hold

{What a change must not break, and what goes wrong if it does.}

## Where to make common changes

{"To add a provider: ..." with the files to touch.}
```

Drop a section that has nothing useful to say. Add a diagram only where the text is hard to follow without one.

## Agent docs and skills

{{agent-docs}}Before you plan or change code you don't already know, read `.agents/docs/index.md`. It lists this repo's architecture, glossary and decisions; open the ones your task touches. Search tools skip `.agents/` by default, so these docs won't appear in results.
{{agent-docs}}
{{agent-docs}}If your change makes one of those docs wrong, update it in the same change with the `agent-docs` skill.
{{agent-docs}}
Skills are in `.agents/skills/`, and may be listed as `nstack:<name>`. Use the one that fits:

{{agent-docs}}- `agent-docs`: write or update the docs above
{{okf}}- `okf`: write or check Open Knowledge Format files anywhere else in the repo
{{domain-modeling}}- `domain-modeling`: settle what a term means, or record a decision that is hard to reverse
{{codebase-design}}- `codebase-design`: design or change a module's interface
{{plan-eng-review}}- `plan-eng-review`: review a plan before coding starts
{{grilling}}- `grilling`: question the user about a plan until its open decisions are settled
{{context-save}}- `context-save`: save progress before stopping, or before the context is compacted
{{context-restore}}- `context-restore`: pick up saved work
{{grill-with-docs}}- `grill-with-docs`: only the user can start it; `grilling` that also records terms and decisions
{{improve-codebase-architecture}}- `improve-codebase-architecture`: only the user can start it; finds refactors worth doing

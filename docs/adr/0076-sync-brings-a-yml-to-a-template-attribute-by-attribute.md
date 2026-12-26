# ADR 0076: `sync` brings a workbench yml to a template, attribute by attribute

- Status: accepted
- Date: 2026-12-14
- Implements: #164
- Relates to: [ADR 0057](0057-a-workbench-template-is-a-prepared-yml.md)
  (a template is a prepared yml), [ADR 0019](0019-component-taxonomy-service-feature-dependency.md)
  (what a feature / service is)

## Context

`monoceros init --template` starts a new workbench from a template. There was
no way to bring an existing one to a template's state: the builder replayed the
change by hand, one `add-*` / `remove-*` / edit at a time. Two situations make
that hurt.

After discovery, a small workbench is grown into the one the technical brief
describes: more services, MCP servers, agent roles, options. `init` builds that
as a new workbench, but the person who ran the discovery is left re-typing a
dozen `add-*` commands against the workbench they already have.

In a team, a necessary change lands: an extra service, or a service's
configuration. One builder makes it, turns it into a template and pushes it.
Everyone else pulls the template and has to bring their own yml up to it.

Both are one need: bring an existing `<name>.yml` to the state of a template,
without discarding what the builder added locally.

## Decision

**`monoceros sync <name> [<template>]` aligns the yml with a template as an
attribute-level upsert.** The template is the kind ADR 0057 defines, read from
the same two places `init --template` reads, placeholders filled with this
container's name and runtime before the compare. Per attribute:

- present in the template, absent locally -> added
- present on both sides and equal -> left as is
- present on both sides and different -> a conflict the builder resolves
- present locally, absent from the template -> left untouched

So the template never removes a local addition, and a difference is never
resolved silently. There is no three-way merge: because every conflict is
decided, it does not matter which side changed the value, so the two ymls are
enough to compute the diff.

**The workbench records which template it tracks, so the name is optional.** A
top-level `template:` line holds it. `init --template` writes it, and a bare
`monoceros sync <name>` reads it and compares against that template; naming a
template on the command line overrides the recorded one and becomes the new
record. The record is for ergonomics, not for the diff (the diff never consults
it): a team member pulls a changed template and runs `monoceros sync <name>`
without repeating its name. A config with no record (composed from `--with-*`,
or hand-written) is named once; sync then remembers it. The field is bookkeeping
only, ignored by the apply pipeline and by the diff, and `create-template`
strips it, because a template has no origin of its own.

**The comparison is semantic, over the parsed config, not textual.** `options`
(features, MCP servers), a service's `env`, a language's options, `git.user`
and `resources` are compared down to the single key, because that is where a
builder's own setting lives: a changed permission mode, one edited env var. A
keyless list (`aptPackages`, `routing.ports`, `installUrls`) is a set union. A
richer value with no key to merge on (a service's `volumes`, a `healthcheck`)
is compared as one block.

**No removal in v1.** "The template no longer mentions X" does not mean "remove
X": it could be a legitimate local addition just as easily. Removal stays
explicit (`remove-*`).

**Conflicts are the only decision.** Interactively, `sync` asks per attribute.
`--prefer=mine|template` resolves them all one way without asking. Without a
terminal and without `--prefer` (a script, `--yes`), conflicts abort and are
listed rather than resolved silently; additions still apply. A whole new entry
is appended through the same AST the `add-*` commands write, a changed value is
set in place, and the `${VAR}` references the merge introduces are seeded into
`<name>.env`, a service's with its dev defaults and the rest blank, the same
contract `init` and `add-*` keep (corrected in
[ADR 0078](0078-a-template-may-name-a-component.md)). The builder then
runs `monoceros apply <name>`.

## Consequences

- A new entry copied from the template carries its fields but not the
  template's header comments; the catalog headers `add-*` writes are not
  reproduced. The values are what matter for apply.
- `sync` runs the prompt `init` and `add-*` run, for the keys its additions
  brought into the env file and that neither env file has a value for. With
  `--yes` or without a terminal it names the blank ones. (Until
  [#187](https://github.com/getmonoceros/workbench/issues/187) it never asked.
  A template that names `agent-roles` then left the model and effort of every
  role empty, and the roles ran on the session's model.)
- The source is a workbench template, not an arbitrary yml. For the discovery
  case, the technical brief's target is filed as a template first, then synced.

# ADR 0078: A template may name a component instead of spelling it out

- Status: accepted
- Date: 2026-12-26
- Implements: [#185](https://github.com/getmonoceros/workbench/issues/185),
  [#184](https://github.com/getmonoceros/workbench/issues/184)
- Amends: [ADR 0057](0057-a-workbench-template-is-a-prepared-yml.md) (a
  template is a prepared yml),
  [ADR 0076](0076-sync-brings-a-yml-to-a-template-attribute-by-attribute.md)
  (`sync`)

## Context

ADR 0057 made a template a complete workbench yml in which nothing is composed.
That fits a template somebody makes from a workbench that works, with
`create-template`. It does not fit a template made from a list.

That list exists: the technical brief of a Workbook says which services,
features and MCP servers a project needs. The team wants it as a template, so
that a colleague starts with `init --template` and everyone else runs `sync`.
A complete service block holds an image tag, a healthcheck and a volume. The
Workbook does not know them, and an agent asked to write them guesses.

## Decision

**A template may name a catalog component, and the CLI fills it in.** A service
or an MCP server by `name:` alone, a feature by its short name in `ref:`:

```yaml
services:
  - name: postgres
features:
  - ref: browser
mcpServers:
  - name: context7
```

**The entry that comes out is the one the matching `add-*` command writes**,
through the same functions: the block, the catalog's header comment, the
`${VAR}` references. It takes the place of the short one, and a comment the
template has above the short entry stays.

**It happens where a template is read**, before anything else sees it. `init`,
`sync` and `list-components` work with the complete yml, and so does the config
schema: a workbench yml in `container-configs/` still needs every service
written out. A named component therefore exists in templates only.

**A template that names nothing is passed through byte for byte.** What ADR 0057
says about written-out templates still holds for them.

**An unknown name is an error with the template's path.** Unlike a missing
descriptor behind a complete block, there is nothing to run here.

**A template pins nothing by naming.** A named service gets the version the
catalog has when `init` or `sync` runs. Whoever wants a certain image writes the
block out.

## `sync` seeds what `init` seeds

`sync` used to write every `${VAR}` blank, so a database it added came up
without a password and stopped. Both now seed a service from the same function
(`serviceEnvSeeds`): the dev default of the descriptor version the block names,
blank where there is none.

Two more differences between the two are gone. The runtime placeholder is
filled with the version the workbench is pinned to, as ADR 0076 describes it, so
a new runtime no longer shows up as a conflict. And `agent-roles` added by
`sync` gets its model and effort lines for the agents the workbench has.

## Consequences

- A template can be generated from a list of names, by the Workbook app or by
  hand, without knowing an image tag.
- Two workbenches started from the same template a month apart can carry
  different versions of a service. The `ref:` line records which, and
  `upgrade` moves them.
- Renaming a component breaks templates that name it, as it breaks an
  `add-*` command in somebody's notes. The error names the file.

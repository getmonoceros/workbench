# Template: technical-brief.md

Replace every `{...}` hint. Headings, labels and prose are written in the output
language; the English text below gives the meaning, not the literal words. Field
names, directive names, the `**Must satisfy:**` marker, catalog ids and the
`shape` and `arrow` values stay as they are.

No meta preamble ("This document captures …"). The file opens with the
architecture.

```markdown
---
id: technical-brief
type: technical-brief
title: Technical Brief
owner: {handle}
diagram:
  nodes:
    - { id: {part id}, title: {Part title}, tech: {technology}, shape: box }
    - { id: {part id}, title: {Storage}, tech: {e.g. Postgres}, shape: store }
    - { id: {part id}, title: {External system}, tech: {what it is}, shape: external }
  edges:
    - { from: {part id}, to: {part id}, label: {protocol or purpose}, arrow: to }
monoceros:
  name: {workbench name}
  template: {chosen template; leave the line out without one}
  languages: [{id}, {id}]
  services: [{name}, {name}]
  features: [{coding agents}, workbook, agent-roles, {code-host feature}, {...}]
  mcpServers: [monoceros-docs, {...}]
  aptPackages: [{package}]
  ports: [{port number}]
  repos: [{full HTTPS URL}]
---

{Architecture at a glance: two to four sentences of prose, how the parts play
together - frontend, backend, which data goes where, which services are
involved.}

## {Building blocks}

:::part[{Part 1, e.g. the backend}]{#{part-slug}}
{Its job in one or two sentences, and who it talks to.}
:::

:::part[{Part 2}]{#{part-slug}}
{...}
:::

## {Technology decisions}

:::decision[{Area, e.g. Backend}: {Decision}]{#{decision-slug}}
{Rationale, with the rejected alternative in a clause, and whether it is a
Monoceros service, a feature or an app-owned dependency not in the mapping.}
**Must satisfy:** {One sentence, what the decision is checked against.}
:::

:::decision[{Data storage}: {Decision}]{#{decision-slug}}
{...}
**Must satisfy:** {...}
:::

## {Operating frame}

:::constraint[{Constraint 1, e.g. load}]{#{constraint-slug}}
{The constraint in an order of magnitude, and the decision it drove.}
:::

## {Cross-cutting conventions}

:::convention[{Convention 1, e.g. authentication}]{#{convention-slug}}
{One line.}
:::

## {Deployment}

{Target and mechanics, as far as known. While undecided, one sentence that the
target is still to be decided, and then not additionally an open point.}

## {Open points}

:::open[{Point 1}]{#{topic-slug}}
{What needs clarifying or doing, and what it decides.}
:::
```

Rules:

- **The lead paragraph** is the architecture at a glance, the prose before the
  first heading, one paragraph. Not a meta intro.
- **Six sections in this order**, each with its heading in the output language.
  A section with nothing in it keeps its heading.
- **`title`** stays `Technical Brief`: the type name is language-neutral.
- **`diagram`** from three parts up; below that, leave the whole field out and
  the viewer draws the parts as a plain flow. Every node `id` is a `:::part` id,
  every edge's `from` and `to` a node id. `shape` is `box`, `store` or
  `external`; `arrow` is `to`, `from`, `both` or `none`. Quote a `title`, `tech`
  or `label` that holds a comma or `: `.
- **`monoceros`** carries the full set the workbench needs, the defaults
  included, because the viewer derives both the `init` and the `add-*` commands
  from it. Leave out a list that stays empty. `services` by name, never with
  `@<version>`. `ports` are numbers. `repos` holds only HTTPS URLs on
  github.com, gitlab.com or bitbucket.org. Nothing goes in that has no catalog
  entry and no file yet: that is an open point.
- **One decision, one block**: `{Area}: {Decision}` as the label, the rationale
  with the rejected alternative, and the `**Must satisfy:**` line as the **last
  line of the body**, one sentence on one line. No other bold text in a decision
  body: the viewer splits the block at the first bold marker.
- **Operating frame**: every entry names a constraint **and the decision it
  drove**; an entry that drove nothing belongs in the open points. No catalogue
  of non-functional requirements.
- **Cross-cutting conventions**: three to five, one line each. With more than one
  subject area in the domain model, one of them is the internal structure (one
  module per area, only the owner writes, no circle, and the check by name).
- **Open points**: only what is undecided about the product, plus the commands
  the viewer cannot render from the lists. Never a feature's setup, a token or an
  `.env` entry. Slug them by topic: a settled one becomes a
  `:::decision[...]{#same-id}` in the technology decisions.
- **Ids** are unique within the file and kept through rewording: enablers point
  at decision and open ids in their `decisions`.

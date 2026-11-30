# Templates: workbook.yml and brief.md

Replace every `{...}` hint. Headings, labels and prose are written in the output
language; the English text below gives the meaning, not the literal words. Field
names, directive names and the board values stay as they are.

## `workbook.yml` (only when the Workbook is new)

```yaml
schemaVersion: 1
product: {Product name}
language: {de | en | ... the output language}
brief: brief
board:
  - Backlog
  - Ready
  - In Progress
  - In Review
  - Done
```

The board is the work-item workflow stories and tasks move along. Keep the
default unless the user names their own states, then write theirs in order.

## `brief.md`

```markdown
---
id: brief
type: brief
title: {Product name}
owner: {handle}
platform: {e.g. PWA; leave the line out while the frame names none}
---

## {Pitch}

{In one sentence: for whom, what, which value.}

## {Problem}

{Two to four sentences of prose: the actual problem and its cause.}

## {Audience}

:::group[{Group 1, by role}]{#{group-slug}}
{Who they are and why they have the problem.}
:::

:::group[{Group 2}]{#{group-slug}}
{...}
:::

## {Core capabilities}

:::capability[{Capability 1}]{#{capability-slug}}
{What the system must do, not how. Enumerate where it can be enumerated.}
:::

:::capability[{Capability 2}]{#{capability-slug}}
{...}
:::

## {Out of scope}

:::exclusion[{Exclusion 1}]{#{exclusion-slug}}
{Why it is deliberately left out.}
:::

## {How we know it works}

:::signal[{Signal 1}]{#{signal-slug}}
{An observable event, not a metric apparatus.}
:::

## {Assumptions / frame}

:::frame[{Frame 1}]{#{frame-slug}}
{A technical or organisational assumption, or a stage postponed on purpose
together with what has to be done today to keep it open.}
:::
```

Rules:

- **Seven sections in this order**, each with its heading in the output
  language. The pitch and the problem are plain prose; the viewer gives them the
  anchors `pitch` and `problem`.
- **Audience by role**, one `:::group` per role, even where one person fills two
  of them in practice. The group id is what a persona's `segments` names.
- **Capability ids are the bridge** to journeys and enablers. Slug them short and
  speaking (`offline-sync`, `bulk-export`); they stay when the title changes.
- **Out of scope is exclusion only.** A stage that is deliberately postponed goes
  into the frame instead.
- **Degree, not absoluteness** in every section.

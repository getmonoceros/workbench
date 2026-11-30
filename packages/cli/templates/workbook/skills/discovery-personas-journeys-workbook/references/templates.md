# Templates: persona and journey

Replace every `{...}` hint. Headings, labels and prose are written in the output
language; the English text below gives the meaning, not the literal words. Field
names, directive names, ids and the `status` values stay as they are.

## `personas/<slug>.md`

```markdown
---
id: {first name, lower-case slug: clara}
type: persona
title: {Name}, {age}
owner: {handle}
role: {one-line characterization: what the person does, not an adjective}
segments: [{group-id from the brief}]
---

{Summary: one paragraph. Context, situation, why the problem hits exactly them.}

## {Expectations}

:::expectation[{Expectation 1, short title}]{#{expectation-slug}}
{One or two sentences of reasoning, with a number or a consequence.}
:::

:::expectation[{Expectation 2}]{#{expectation-slug}}
{...}
:::

:::expectation[{Expectation 3}]{#{expectation-slug}}
{...}
:::
```

Rules:

- **The title is name and age only.** The characterization goes into `role`, so
  the viewer shows both without parsing the title apart.
- **`segments` are `:::group` ids of the brief**, a list, since a persona may sit
  in several groups. Read them from `brief.md`; never write one that is not there.
- **The summary is the lead paragraph**, before the first heading. The viewer
  gives it the anchor `summary` and shows it wherever a journey names the persona.
- **Three to four expectations**, each motivating at least one core capability.
  The id is what a journey's `expectations` names (`clara#exp-fast`): slug it from
  the title, or shorter, and keep it when the title changes.

## `journeys/J-NNN.md`

```markdown
---
id: J-{NNN}
type: journey
title: "J-{NNN}: {the action}"
owner: {handle}
status: blue
personas: [{persona-id}]
capabilities: [{capability-id}, {capability-id}]
expectations: [{persona-id}#{expectation-id}, {persona-id}#{expectation-id}]
---

{Summary: one sentence.}

## {Trigger}

{The moment only: weekday, time, the state of things. Two or three sentences.}

## {Progression}

:::step{#{seven hex digits}}
{Movement 1: the starting situation. Who they are, what undertaking, for whom,
and what the thing is.}
:::

:::step{#{seven hex digits}}
{Movement 2: why the product enters, said out loud.}
:::

:::step{#{seven hex digits}}
{Movement 3: the actions in order, each one named. One or more steps.}
:::

:::step{#{seven hex digits}}
{Movement 4: the outcome, what is different now.}
:::

## {Pain points today}

:::pain[{Pain point 1, short title}]{#{pain-slug}}
{Reasoning: what goes wrong today.}
:::

## {What the app changes}

:::change[{Change 1, short title}]{#{change-slug}}
{Reasoning: what is different with the product.}
:::

## {Risks}

:::risk[{Risk 1, short title}]{#{risk-slug}}
{What makes delivering this journey costly, uncertain or tight on time.}
:::

## {Acceptance}

:::criterion[{Criterion 1, short title}]{#{criterion-slug}}
**{Given}** {the starting state},
**{when}** {the persona's actions},
**{then}** {the observable outcome}.
:::
```

Rules:

- **Seven parts in this order**: summary (no heading), trigger, progression,
  pain points, changes, risks, acceptance. The viewer finds the trigger as the
  first prose section, so nothing goes before it.
- **The title starts with the id and names the action**, quoted because of the
  colon. The id is the next free `J-NNN` in `journeys/`.
- **`status: blue`** on every new journey. `yellow` and `green` only on the user's
  word.
- **`personas`, `capabilities` and `expectations` point upstream** and resolve to
  ids on disk: persona files, the brief's `:::capability` ids, the personas'
  `:::expectation` ids. Every persona in `expectations` is in `personas`. The
  journey's stories are never listed here; they point at the journey.
- **The progression runs in four movements**, one `:::step` per paragraph, never a
  single paragraph. A step has no label; its id is a generated seven-digit hex
  handle, made once and kept with its paragraph through edits and moves.
- **Trigger is the moment only.** The starting situation belongs in the first
  step; written in both places it stands twice.
- **Pain points and changes**: three to four each, two independent lists, never
  linked as pairs. A pain point no change answers is a finding to name.
- **Risks only when a risk is named.** Otherwise leave the heading and its blocks
  out entirely, never an invented risk or an empty section. A risk named later
  adds the section in exactly this place, after the changes and before the
  acceptance.
- **Acceptance**: one to three criteria in Given / When / Then, the keywords in
  bold and in the output language, derived from the actions and the outcome.
  Always written open (`{#id}`, no `done`).
- **Prose links** to another entity use the viewer's route:
  `[Clara](/personas/clara)`, `[J-002](/journeys/J-002)`,
  `[Offline arbeiten](/brief#offline-sync)`. A link is never a ref.

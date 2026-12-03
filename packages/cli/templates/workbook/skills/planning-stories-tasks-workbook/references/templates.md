# Templates: enabler, story, task and bug

Replace every `{...}` hint. Headings, labels and prose are written in the output
language; the English text below gives the meaning, not the literal words. Field
names, directive names, `kind` values, readiness values and board values stay as
they are.

## Common rules

- **The title starts with the id**, quoted because of the colon:
  `"S-012: Programmpunkte anlegen und ordnen"`. A story's title names the
  function the persona gets, a task's what gets done.
- **The lead is the prose before the first `##` heading.** The viewer gives it
  the anchor `lead`.
- **Sections in this order**, with headings in the output language. The viewer
  finds the plain sections by position, so none is added, dropped or moved
  (an enabler's risks are the one exception: left out entirely when none is
  named).
- **Acceptance criteria** are `:::criterion[Title]{#slug}` blocks, always written
  open, never with `done`. The body is Given / When / Then, each keyword bold and
  in the output language, each starting a line (`**Gegeben** ...,`
  `**wenn** ...,` `**dann** ...`). The slug follows the rules' "Anchors" and is
  unique within the file.
- **Links in prose** use the viewer's route: `[J-002](/journeys/J-002)`,
  `[E-001](/enablers/E-001)`, `[T-003](/tasks/T-003)`,
  `[Technical Brief](/technical-brief#dec-pdf)`. A link is never an edge; the
  frontmatter carries the edges.
- Directives open alone on their line, close with `:::` alone on a line, and
  never nest.

## `enablers/E-NNN.md`

```markdown
---
id: E-{NNN}
type: enabler
title: "E-{NNN}: {What this enabler builds or settles}"
owner: {handle}
kind: {exploration | architecture | infrastructure | compliance}
status: blue
capabilities: [{capability-id}]
decisions: [{decision-or-open-id}]
---

{Lead: what this enables, in one to three sentences. The journeys it matters for
as links.}

## {Reason}

{One paragraph: why this is needed now. Exploration: the open question.
Architecture and infrastructure: the change that forces it. Compliance: the
obligation.}

## {Scope}

{What it concretely builds or settles, and where it stops: what a persona still
cannot do once it is done. Exploration: the question, the candidates compared,
and that the result is a decision in the technical brief, not a built function.}

## {Risks}

:::risk[{Risk}]{#{risk-slug}}
{What could go wrong and what it would cost the journeys that build on this.}
:::

## {Acceptance}

:::criterion[{Criterion}]{#{criterion-slug}}
**{Given}** {initial situation},
**{when}** {something is done},
**{then}** {what is true afterwards}.
:::
```

Rules:

- **`status: blue`** on creation. `yellow` and `green` only on the user's word.
- **`capabilities`** are the brief's `:::capability` ids this enabler makes
  possible; an infrastructure or compliance enabler often enables none, then the
  line is left out.
- **`decisions`** are `:::decision` ids in the technical brief it implements, or
  for an exploration the `:::open` id it settles. Leave the line out when there
  is none.
- **Risks** only when one is named; otherwise the whole section goes.
- **Exploration acceptance** ends in the question answered and the decision
  recorded in the technical brief.

## `stories/S-NNN.md`

```markdown
---
id: S-{NNN}
type: story
title: "S-{NNN}: {The function the persona gets}"
owner: {handle}
parent: J-{NNN}
status: {the first value of workbook.yml board}
personas: [{persona-id}]
subjectArea: {subject area name from domain-model.yml}
design: {screen-id from design.md}
---

{As a {persona} I want {capability the persona can carry out afterwards}, so
that {value}.}

## {Business context}

{A few sentences on the need behind it, enough that the business sense is clear,
not a one-sentence reference. A further journey this story touches as a link:
[J-{NNN}](/journeys/J-{NNN}).}

## {Implementation notes}

- {Subject area: only where the story touches a second area - say whether it is
  two functions or one area acting at the other's request}
- {Data: entities and attributes from the domain model, schema, migration}
- {Service: endpoint, validation, authorization}
- {View: the screen the persona operates, states, keyboard use}
- {Delivery: routing, caching, headers - whatever the promise depends on}
- {Integrations: auth, storage, external services}
- {Edge cases}
- {Risks: what a risk named on the journey means for this story - only where
  the journey names one}
- {Boundary check: only on the first story with code, with more than one area}
- {Test level}
- {Technical brief: the decisions it builds on, as links}

## {Acceptance criteria}

:::criterion[{Criterion}]{#{criterion-slug}}
**{Given}** {initial situation},
**{when}** {the persona does something},
**{then}** {what they can see or do afterwards}.
:::
```

Rules:

- **`parent`** is one journey, the one where the persona triggers the function.
  Never a list, never an enabler.
- **`status`** is the first value of `board` on creation. Moving it is the
  development flow's.
- **`personas`** are the persona files who carry the function out, usually the
  persona of the parent journey.
- **`subjectArea`** is the area whose entities the story changes, also when the
  domain model has only one.
- **`design`** is the `:::screen` the persona operates. Leave the line out only
  when the story touches no screen, and say so to the user.
- **Implementation notes are a list**, not prose. The bracketed items are a
  checklist of layers; write the ones the promise needs, in the form a person's
  own story in this Workbook already has.
- **Criteria from the persona's viewpoint**: what they do and what they then
  see. Test levels go into the notes.

## `tasks/T-NNN.md`

```markdown
---
id: T-{NNN}
type: task
title: "T-{NNN}: {What gets done}"
owner: {handle}
parent: {J-NNN or E-NNN}
status: {the first value of workbook.yml board}
---

{Lead: what this task does and why, in one to three sentences.}

## {Context}

{Where it comes from and what it feeds: the journey or the enabler it serves,
the sibling tasks it builds on or hands to, as links. The technical brief decision it
implements, as a link, when that is its source.}

## {Implementation notes}

- {Concrete steps, files, tools}
- {What is measured or recorded}

## {Acceptance criteria}

:::criterion[{Criterion}]{#{criterion-slug}}
**{Given}** {initial situation},
**{when}** {the task's work is done},
**{then}** {what is true afterwards}.
:::
```

Rules:

- **`parent`** is one journey or one enabler: the journey that needs the work
  first, or the enabler it belongs to when it belongs to no journey.
- **`status`** is the first value of `board` on creation.
- **No persona sentence**: a task's lead says what is done and why.

## `bugs/B-NNN.md`

```markdown
---
id: B-{NNN}
type: bug
title: "B-{NNN}: {What goes wrong}"
owner: {handle}
parent: {S-NNN or T-NNN}
criterion: {the criterion id in the parent}
status: {the first value of workbook.yml board}
---

{Lead: what goes wrong, as the person saw it, in one to three sentences. The
broken criterion of the parent as a link: [S-012](/stories/S-012#criterion-slug).}

## {Steps to reproduce}

- {What the person did, one step per line}
- {What they saw instead of what the criterion says}

## {Acceptance criteria}

:::criterion[{Criterion}]{#{criterion-slug}}
**{Given}** {the situation of the steps},
**{when}** {the person does what the steps say},
**{then}** {what the parent's criterion promises}.
:::
```

Rules:

- **`parent`** is one story or one task whose `status` is the last `board`
  value. A fault in work that is not done is no bug.
- **`criterion`** is the id of the `:::criterion` in the parent that the system
  no longer meets.
- **`status`** is the first value of `board` on creation.
- **No persona sentence**: a bug's lead says what goes wrong.

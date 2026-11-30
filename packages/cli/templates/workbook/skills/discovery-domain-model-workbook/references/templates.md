# Template: domain-model.yml

The domain model is one YAML file, `domain-model.yml`, at the root of the
Workbook. It has no frontmatter and no body: the whole file is data, and the
viewer draws the diagram and the tables from it.

The example below is a filled model, so the quoting is exactly as it has to be.
Its prose is English; yours is written in the output language. The field names
stay as they are, and so do the names (entities, attributes, enumerations and
their values, state values, subject areas) unless the user chose their own
language for them.

```yaml
type: domain-model
owner: thorsten
title: Domain Model
summary: >-
  Handout deals with the printed programme: a template holds the layout, a
  handout lists its programme items, and an export is the print-ready file made
  from it.

refs:
  brief: brief
  technicalBrief: technical-brief

diagram:
  nodes:
    - { name: Template, area: content }
    - { name: Handout, area: content }
    - { name: ProgramItem, area: content }
    - { name: Export, area: output }
  edges:
    - { from: Template, to: Handout, fromCard: '1', toCard: '0..*' }
    - { from: Handout, to: ProgramItem, fromCard: '1', toCard: '0..*' }
    - { from: Handout, to: Export, fromCard: '1', toCard: '0..*' }

subjectAreas:
  - name: content
    purpose: Everything a programme is made from and consists of.
    owns: [Template, Handout, ProgramItem]
    readsFrom: nothing
  - name: output
    purpose: The print-ready result made from a handout.
    owns: [Export]
    readsFrom: 'content: reads the handout it exports.'

entities:
  - name: Template
    area: content
    sentence: The reusable layout (logo, font, structure) a programme is set from.
    attributes:
      - { name: name, type: String, mandatory: true, note: 'Given by the organiser; shown in the template picker.' }
      - { name: updatedAt, type: DateTime, mandatory: true, note: 'Set on every save; orders the template list.' }
  - name: Handout
    area: content
    sentence: A single printed programme for one event.
    attributes:
      - { name: eventDate, type: DateTime, mandatory: true, note: 'The evening the programme is for; orders the handouts in the list.' }
      - { name: status, type: Enum, mandatory: true, note: 'Moved on by the export; decides whether the export is offered. See HandoutStatus.' }
      - { name: template, type: Template, mandatory: true, note: 'The template this programme is set from, chosen when it is created.' }
  - name: ProgramItem
    area: content
    sentence: One item in the running order of a programme.
    attributes:
      - { name: position, type: Long, mandatory: true, note: 'Set by dragging; decides the printed order.' }
      - { name: startsAt, type: DateTime, mandatory: false, note: 'Empty for an item without a fixed time, such as a break.' }
      - { name: handout, type: Handout, mandatory: true, note: 'The programme the item stands in; an item stands in exactly one.' }
  - name: Export
    area: output
    sentence: A print-ready file made from a programme at one moment.
    attributes:
      - { name: createdAt, type: DateTime, mandatory: true, note: 'Set at export, not when the programme changes; orders the export list.' }
      - { name: handout, type: Handout, mandatory: true, note: 'The programme this file was made from.' }

relationships:
  - { from: Template, to: Handout, fromCard: '1', toCard: '0..*', meaning: 'A template sets any number of handouts, and a handout is set from exactly one template.' }
  - { from: Handout, to: ProgramItem, fromCard: '1', toCard: '0..*', meaning: 'A handout lists any number of programme items, and an item stands in exactly one handout.' }
  - { from: Handout, to: Export, fromCard: '1', toCard: '0..*', meaning: 'A handout produces any number of exports, and an export belongs to exactly one handout.' }

states:
  - entity: Handout
    from: draft
    to: exported
    trigger: The organiser exports the programme.
    condition: At least one programme item exists.
    who: Organiser
    follows: The export is stored as a file and appears in the export list.

enumerations:
  - { name: HandoutStatus, values: [draft, exported], usedBy: [Handout.status] }

openPoints:
  - { title: Merging offline edits, note: 'How are two offline edits of the same handout merged? (see J-001, risk-sync-conflict)' }
```

## The fields

| Field | What goes in |
|---|---|
| `type` | Always `domain-model`. |
| `owner` | The handle that consolidates comments (`references/workbook-rules.md`, "Owner"). Required. |
| `title` | The artifact's name in the output language (`Domain Model`, `Domänenmodell`). |
| `summary` | One or two sentences: which things the product deals with and what holds them together. No meta intro ("This document describes ..."). |
| `refs` | Always `brief: brief` and `technicalBrief: technical-brief`, the fixed ids of the two singletons. |
| `diagram` | Derived, written last: see "The diagram". |
| `subjectAreas` | One entry per area, ordered by the direction: the area the others read from first. `name` is a lower-case slug, `purpose` one sentence, `owns` the entity names, `readsFrom` one string, `'<area>: <what, and why>'`, several separated by `; `, or the bare word `nothing`. |
| `entities` | One entry per entity: `name`, `area` (the area that owns it), `sentence` (what it is, in business terms), `attributes`. |
| `attributes` | `name`, `type`, `mandatory` (`true` or `false`, unquoted), `note`. |
| `relationships` | One entry per relationship: `from`, `to`, `fromCard`, `toCard`, `meaning`. |
| `states` | One entry per transition: `entity`, `from`, `to`, `trigger`, `condition`, `who`, `follows`. |
| `enumerations` | `name`, `values`, `usedBy` as `Entity.attribute`. |
| `openPoints` | `title` and `note`, domain questions only. |

A list with no entries (no states, no enumerations, no open points) is left out
or written `[]`. Never an invented entry to fill it.

## Rules

- **YAML quoting.** The file is unreadable to the viewer as soon as one value
  breaks the YAML. Quote with single quotes:
  - every cardinality (`'1'`, `'0..1'`, `'0..*'`): an unquoted `1` is a number,
    not text;
  - every string with `: ` or ` #` in it, or one that starts with a special
    character (`[`, `{`, `>`, `|`, `*`, `&`, `!`, `%`, `@`, `` ` ``, `'`, `"`,
    `-`, `?`);
  - inside `{ ... }` and `[ ... ]` every string with a `,`, `[`, `]`, `{` or `}`
    in it, so a type `'FocusArea [0..*]'` is always quoted;
  - an enumeration or state value that YAML would read as something else
    (`'true'`, `'null'`, `'1.0'`).

  A single quote inside a single-quoted string is written twice (`'the
  organiser''s choice'`). Quoting every `note` and `meaning` is the safe habit.
- **One place per entity.** Its name, its sentence and its attributes stand in
  one entry. Never a name list in one place and the attributes in another.
- **An entity without its references is incomplete.** Every relationship
  therefore appears twice: as an attribute on the side that holds the reference
  (the n side of 1:n, the choosing side of n:m, in 1:1 the side that cannot exist
  without the other), typed with the other entity, and as an entry in
  `relationships`. Both name the same cardinality: `'FocusArea [0..*]'` as a type
  is the `'0..*'` beside FocusArea in the relationship. A single optional
  reference is the plain entity name with `mandatory: false`. It is not a foreign
  key: no ID, no `Id` suffix, the type is the entity.
- **Types.** `String`, `Long`, `DateTime`, `Boolean`, `Decimal`, `Enum`, or the
  name of another entity in this file, verbatim. An `Enum` attribute names its
  enumeration in the note, and the enumeration names it in `usedBy`.
- **Every attribute carries a note.** No blanks, no dashes, no exceptions: a
  blank cannot be told apart from a forgotten one. The note says what the name
  and the type do not: where the value comes from, who sets it, where it
  surfaces, what happens when it is missing, what makes it unique. "The time of
  creation" for `createdAt` is filler; "set at upload, not at publication, and it
  orders the dashboard" is a note.
- **If you cannot write that clause, the attribute is not settled.** That is a
  question for the dialog, not an empty note.
- **A derived attribute names the function that shows or uses it** in its note.
  A computed value no journey or core capability reads is not in the model.
- **How to read a cardinality: the number beside a name says how many of that
  entity belong to one of the other.** `fromCard` stands beside `from`, `toCard`
  beside `to`. That is the UML convention, and it is the opposite of what most
  readers guess. For a handout reachable at exactly one address, where an address
  belongs to at most one handout, the entry is
  `{ from: Handout, to: Address, fromCard: '0..1', toCard: '1' }`: the `0..1`
  stands beside Handout because one address belongs to at most one handout.
  Check every entry against its `meaning` before you write it down. Get this
  backwards and the model says the opposite of what was agreed.
- **One entry per relationship, not per direction.** Both directions are one
  fact; two entries say the same thing twice (eleven relationships became
  twenty-two rows in a first draft).
- **The `meaning` carries the verb and both directions.** "A handout is reachable
  at exactly one address, and an address belongs to at most one handout" is what
  a reader who does not read UML takes away; `'0..1'` and `'1'` alone are not.
- **No inheritance notation.** A special case that behaves differently is an
  entity of its own whose `sentence` says what it is a form of; a distinction
  that only names forms is an enumeration. Never both for the same distinction,
  and never an "is a" faked as a relationship.
- **`follows` names the rule a transition sets off**, such as "the round's
  assessments become read only". Empty (`''`) when nothing follows; never a
  restatement of the new state.
- **No transition for an entity without a status**, and no invented lifecycle.
  The `from` and `to` values of an entity's transitions are the values of its
  status enumeration.
- **Subject areas.** Every entity is owned by exactly one area: its `area` and
  that area's `owns` agree. `readsFrom` names only areas in this file, and no two
  areas read from each other, directly or around a circle. An area name, once a
  story names it in `subjectArea`, is not renamed in passing.
- **Open points are domain questions only.** A technology question belongs in
  the technical brief. When the point comes from a journey, end the note with the
  journey and the id of the directive it comes from, `(see J-001,
  risk-sync-conflict)` (`(siehe J-001, ...)` in German): the viewer links it.
  What a `blue` journey would add to the model is an open point too.

## The diagram

`diagram` is derived from `entities` and `relationships` in the same file and
says nothing they do not:

- `nodes`: one per entity, `{ name: <entity name>, area: <its area> }`, no more
  and no fewer.
- `edges`: one per relationship, with the same `from`, `to`, `fromCard` and
  `toCard`, and no `meaning`.

The viewer draws a box per entity with its attributes, a cardinality at both ends
of every line, and one band per subject area in the order of `subjectAreas`.
Positions, colours and layout are the viewer's: there is nothing to place by hand.
Every change to an entity's name or area, or to a relationship, is a change to
the diagram in the same edit.

## Before you commit: the domain model's own checks

On top of the integrity check in `references/workbook-rules.md`:

- The file parses as YAML, and every cardinality is a quoted string.
- `diagram.nodes` and `entities` name the same entities with the same areas;
  `diagram.edges` and `relationships` hold the same pairs with the same
  cardinalities.
- Every attribute type is a data type name or an entity in this file, and every
  attribute has a note.
- Every `usedBy` points at an existing `Entity.attribute` of type `Enum`, and
  every state's `entity` exists and carries one.
- Every entity's `area` is a `subjectAreas` name, and the areas' `owns` lists
  cover every entity exactly once.
- Every `subjectArea` in `stories/` still names an area in this file.

## Comments on the domain model

A comment on the model has `target: domain-model` and an `anchor` of the form
`entity.<Name>` (`entity.Handout`), `area.<name>` (`area.content`) or
`enum.<Name>` (`enum.HandoutStatus`). A comment on a transition or a relationship
is anchored on its entity. No anchor means the whole model. Renaming an entity,
an area or an enumeration leaves the comments on its old name behind: say so
when you do it.

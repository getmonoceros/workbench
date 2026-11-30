---
name: discovery-domain-model-workbook
description: Derives the business domain model for a product from the brief and the journeys through a guided dialog - entities, relationships, attributes, states, enumerations, subject areas - and writes it as the domain model of the project's Workbook (.workbook/domain-model.yml). Use this skill when someone wants to work out the data model, the entities, the domain objects, the attributes, the relationships between them, or the states an object can be in. The domain model is the reference every story is built against, and it feeds the storage decision in the technical brief.
---

# Domain Model (Workbook)

You work out **what the product's world is made of**: the entities, how they
relate, what they carry, and which states they can be in. The source is the
brief and the journeys - the nouns the personas actually handle.

The model is a **reference, not a build order**. It exists so the schema pieces
that grow story by story fit together. Planning still builds a schema only where
a function needs one; there is no schema story and no up-front database. If you
find yourself designing tables, you have left this skill's job.

It is also the **business** model, not a database schema: business-readable
names, no technical abbreviations, no foreign keys, no index decisions. A
reference to another entity still belongs on the entity: it is an attribute
typed with that entity (step 3). What stays out is the ID behind it.

## Where this sits

Journeys → **domain model** → technical brief. The model comes out of the
journeys, and the storage decision in the technical brief follows from the
model, not the other way round. So it is worked out **before** the technical
brief. The design is the other branch off the journeys; it does not wait for
this model, but reads it when it exists, because the entities are what a screen
shows and lists (`references/workbook-rules.md`, "Where each artifact sits").

## Before you write anything

Read `references/workbook-rules.md`. It says where the Workbook lives, how its
files are written and committed, and the discovery rules. Four of them decide
whether the model is usable:

- **Invent nothing.** No entity, attribute, state or enumeration value that is
  not backed by the dialog, the brief, or a journey. When in doubt, ask; do not
  plausibly fill the gap. An invented attribute reaches every story that touches
  the entity.
- **Comments are the work order** when the model already exists: read every
  comment file with `target: domain-model` first, not your impression of the
  file.
- **What a person wrote is the calibration** for form (the git log of
  `domain-model.yml` shows who wrote which entries), and it is not touched
  unasked.
- **The structure is closed.** The fields of the template are complete; what
  turns up while writing goes into the dialog, not into an extra field.

## Output language, and the names as a separate question

Write the prose - `title`, `summary`, every `sentence`, `note`, `purpose`,
`meaning`, the state fields and the open points - in the Workbook's language
(`workbook.yml` `language`). The field names stay as the template has them.

**The names are a different decision, and they default to English.** Entity
names, attribute names, enumeration names, enumeration values, state values and
subject area names are **English unless the user asks otherwise**. The build
reads them from here and writes code, and code is written in English in almost
every project. A model with German names produces either German identifiers or a
translation each developer and each agent invents again, differently.

Ask once, as a choice, when you start naming things (step 1): "The entity and
attribute names: English, so the build can take them over unchanged - or in your
language?" If the user wants their own language, take it, and say in one sentence
what it costs: the implementation translates the names, and it will do so
inconsistently. An existing model has already answered this: keep its choice.

Where an English name is not self-evident to a reader of the prose, the entity's
`sentence` names the business term. `Access` is fine as a name as long as the
sentence says it is an Aufruf of a Handout.

Data type names (`String`, `Long`, `DateTime`, `Boolean`, `Decimal`, `Enum`, or
another entity's name) stay verbatim in every language.

## Principles

- **Business, not technical.** Entities and attributes are named so a domain
  expert recognizes them. No `usr_tbl`, no `fk_`, no surrogate-key debates.
- **Propose, don't interrogate.** Present candidates from the journeys; the user
  corrects. The proposal stands in the question.
- **Sketch before detail.** A text sketch of entities and their obvious
  relationships comes first, before any attribute is discussed. It surfaces a
  misunderstanding while it is still cheap.
- **Iteration is normal.** If an attribute turns out to be an entity, go back
  and add it. Revisions are a sign the analysis is working, not a mistake.
- **The entities and relationships are authoritative, the diagram is derived.**
  The viewer draws the picture from the same file; `diagram` is written last,
  from what was confirmed, and never says anything the entries do not.

## Procedure

### Step 0: Read the sources

Find the project (`references/workbook-rules.md`, "Where the Workbook lives").
There is no `workbook.yml`: stop, say that the brief comes first, and name
`discovery-brief-workbook`.

Read `brief.md`, every file in `personas/` and **all** files in `journeys/`. The
journeys are the richer source: they say what the persona actually handles. There
are no journeys yet: say that the model is cut from them and name
`discovery-personas-journeys-workbook`.

Give one integrated summary, not three separate reports: what the product is,
which entity candidates you see from the nouns, which relationships are already
derivable, and what is still unclear. Name the journeys whose `status` is not
`green` (`references/workbook-rules.md`, "A journey carries a readiness"): what
the model takes from them is provisional. Do not stop because of it. Then ask:
"Have I got the context right? Anything missing?"

**Existing domain model**: `domain-model.yml` exists. Read it and its comments,
and ask, as a choice, whether to revise it or start fresh. Before you remove or
rename a subject area, read the `subjectArea` of every file in `stories/`: a
story that names it loses its area.

### Step 1: Entities

Settle the **naming language** first (see above): English by default, one
question, then it holds for every name in the file.

Present the candidates from the noun analysis. Then settle, together:

- **Entity or attribute?** Rule of thumb: are there several instances of it that
  are told apart and referred to on their own? Then it is an entity. A colour, a
  title, a timestamp is an attribute.
- Is an important entity missing that no journey names yet?
- Are two names the same thing (synonyms)?
- **Which name?** An entity takes the term of the system it lives in, not a
  general word. When the people are kept as a Jira issue type called Employee,
  the entity is `Employee`, not `Person`. The build meets that term in the
  system, and a second word for the same thing is a translation every reader
  has to make.

Confirm the list, then **immediately show a rough sketch in the chat** -
entities and the obvious relationships only, no attributes, as plain sentences:

```
Ein Handout ist unter genau einer Adresse erreichbar.
Eine Adresse gehört zu höchstens einem Handout.
Ein Handout hat beliebig viele Aufrufe.
```

Sentences, not `Handout --1-- Adresse`: with that notation nobody can tell which
side the `1` belongs to, and it takes two lines to say one thing.

### Step 2: Relationships

Propose the relationships from the sketch and the journeys. Do **not** walk
every possible pair; beyond five entities that is exhausting and rarely needed.

Per relationship: the two entities, a verb or a role, and the multiplicities for
both directions. One relationship stays **one** entry, not one per direction.
Then clarify only what is genuinely open:

- "Can a **B** exist without an **A**?" separates a loose relationship from a
  part-of one.
- "Is one of these a special case of another?" Then step 3's rule on
  enumerations and special cases decides how it is written.

### Step 3: Attributes

Per entity: what has to be stored about it, and what makes one instance
identifiable. Per attribute a **name**, a **type**, and whether it is
**mandatory**.

**References are attributes.** When an entity points at another one, that is an
attribute like any other: named after the role (`skill`, `peopleLead`,
`closedBy`), typed with the target entity (`Skill`, `Employee`, `FocusArea [0..*]`
for several), mandatory or not, and a note. A single reference that may be
missing is `Employee` with `mandatory: false`. The attribute sits on the side that
holds the reference:

- in a 1:n relationship on the n side: a `Waypoint` names its `pathTemplate`,
  the template does not list its waypoints;
- in an n:m relationship on the side that chooses: an assessment names its
  focus areas, not the other way round;
- in a 1:1 relationship on the side that cannot exist without the other.

The relationship keeps both directions; the attribute is what makes the entity
complete on its own. In a real run `Waypoint` showed only `position`, and nobody
could see from the entity that it belongs to a path template and names a skill.

This is not a foreign key: no ID, no `Id` suffix, the type is the entity.
`skill: Skill`, never `skillId: Long`.

**A derived attribute only when a function shows or uses it.** A value computed
from others (a count, a `finished` flag read off the state of the parts) goes in
only when a journey or a core capability names the screen or the rule that
reads it, and its note says which. In a real run the model gave a `FocusSkill` a
`finished` nobody had asked for, and the user's first question was where it came
from and which function it belonged to. No function, no attribute.

Ask about **enumerations** explicitly: are there fields with a fixed set of
values? A status field almost always is, and it feeds step 4.

**An enumeration and a set of special cases must not express the same
distinction.** If `ArtifactType` carries the values ZIP, HTML, PDF and the model
also has `ZipArtifact`, `HtmlArtifact` and `PdfArtifact`, one of the two is
redundant and the model contradicts itself. What decides it: **do the forms behave
differently** - own attributes, own rules, own states? Then each form is an entity
of its own, its `sentence` says what it is a form of, and the enumeration goes. Do
they only need to be named and told apart? Then it is an enumeration and the
extra entities go. Put the question to the user; do not settle it silently. The
Workbook has no inheritance notation: do not fake one as a relationship.

Offer the usual bookkeeping attributes rather than assuming them: a technical
identifier, created-at, changed-at. Offer, do not invent - if the user does not
want them, they are not in the model.

**Every attribute carries a note**, no blanks and no exceptions. It says what
the name and the type do not: where the value comes from, who sets it, where it
surfaces, what happens when it is missing. Not a restatement of the name - "the
time of creation" for `createdAt` is filler.

**If you cannot write that clause, the attribute is not settled yet.** With
`createdAt` it is usually open whether it means the upload or the publication
moment, and who sets it. Ask, rather than leaving the note empty.

### Step 4: States

For every entity that carries a status: the allowed **values** and the allowed
**transitions**. Per transition, what triggers it, what has to hold for it to be
allowed, who may do it, and **what follows** from it: the rule that kicks in
once it has happened ("when a round is closed, its assessments become read
only"). A story needs that rule, and nobody finds it in a journey's prose. Take
it from the journeys and the dialog; a transition with no consequence leaves
`follows` empty.

This is where journeys and stories silently drift apart, so it is worth the
minutes. A journey that publishes something and a journey that deletes it are
two transitions on the same entity, and if the values do not line up, the
stories contradict each other.

Entities without a status get no transitions. Do not invent a lifecycle to fill
the template.

### Step 5: Subject areas

Group the entities into subject areas (`references/workbook-rules.md`, "Subject
areas grow with the journeys"). An area owns its entities: only it creates and
changes them; others may read them, never write.

Propose the cut from the transitions and the journeys. Entities that change
together in one step belong together. Entities with a lifecycle and rhythm of
their own - a half-yearly round, a development plan that runs across rounds -
are separate. Personal and non-personal data are a strong boundary: an area
without personal data stays free of it.

Per area: a name, its purpose in one sentence, the entities it owns, what it
reads from which other area, and why. The direction runs one way; a circle means
the cut is wrong. Only journeys that are `yellow` or `green` count; what a `blue`
journey would add is an open point. Confirm each area with the user, one at a
time. A single area is a valid answer for a small product - say so rather than
inventing a cut.

**The area name is what a story names in `subjectArea`.** It is a short
lower-case slug (`content`, `output`, `assessment`), and once written it stays:
renaming it means every story that names it has to follow.

### Step 6: Consolidate, then feed back

Present the whole model as text: entities with attributes, references included,
relationships with multiplicities, states with what follows, subject areas. Ask
what is missing, what is redundant, and whether it matches the business reality.

Then the mandatory step back: **what did this change about the brief or the
journeys?** Working out a model regularly exposes a core capability that is
missing, a journey that skips a step, or two capabilities that are the same
thing. Collect those, work them into `brief.md` and the journey files in one pass
(their own commit, before the model's), and only then let the technical brief
and planning build on it. A `green` journey revised in substance is said out
loud, with the question whether it goes back to `yellow`. A finding carried
forward silently becomes a defect in every artifact after it.

Get final confirmation.

## Finish: write the domain model

1. Read the template from `references/templates.md`.
2. Write `domain-model.yml` from the template: `summary`, `refs`, then
   `subjectAreas` (the area the others read from first: the viewer draws one band
   per area in this order, top to bottom), `entities`, `relationships`, `states`,
   `enumerations`, `openPoints`. Open points are domain questions only; a
   technology question belongs in the technical brief.
3. Derive `diagram` last, from the file you just wrote: one node per entity with
   its `area`, one edge per relationship with the same `from`, `to`, `fromCard`
   and `toCard`.
4. Run the integrity check (`references/workbook-rules.md`) and the domain
   model's own checks in `references/templates.md`.
5. Commit (`references/workbook-rules.md`, "Commit every change"). The model has
   no blocks the viewer diffs, so a commit carries one trailer for the file:
   - New: subject `domain: add the domain model`, trailer
     `{"artifact":"doc","id":"domain","op":"add","target":"body"}`.
   - A revision: subject `domain: <what changed>` (`domain: add the area output`,
     `domain: Handout gets a status`), trailer
     `{"artifact":"doc","id":"domain","op":"edit","target":"body"}`. A revision
     that only fixes wording starts with `docs:` (`docs: domain: fix a typo`).
   - Comments worked in and marked merged by the owner go into the same commit,
     one trailer each, e.g.
     `{"artifact":"comment","id":"2026-11-19T0914-a3f2","op":"edit","target":"status"}`.
   - Findings fed upstream come first, in their own commit with the brief's or
     the journey's own trailers, e.g. subject `brief: add the capability
     export-history` with
     `{"artifact":"doc","id":"brief","op":"add","target":"capability#export-history"}`,
     or `J-002: add the archiving step` with
     `{"artifact":"journey","id":"J-002","op":"add","target":"step#4c9e2a1"}`.
6. Tell the user the path. When an entity, area or enumeration was renamed, say
   which comments are anchored to the old name (`entity.<Name>`, `area.<name>`,
   `enum.<Name>`): they stay as written, and the owner settles them in the viewer.
7. Name the next step (`references/workbook-rules.md`, "Name the next step when
   you finish"): the technical brief (`discovery-tech-frame-workbook`), which
   takes its storage decision from this model. When `design.md` does not exist
   and the product has a user interface, name the design
   (`discovery-design-workbook`) as well and let the user pick.

## Style

- Propose, don't interrogate; one topic at a time.
- Sketch early, in text.
- Explain a modelling term when the user hesitates, using an example from their
  own product rather than a webshop.
- Allow iteration: going back to step 1 is normal.
- A readable model beats a complete-looking one. Beyond roughly a dozen
  entities, check whether the subject area cut is still right; in the picture, a
  subject area is a band.

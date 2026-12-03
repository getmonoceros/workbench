---
name: discovery-personas-journeys-workbook
description: Derives the personas and their customer journeys from the brief of a Workbook through a guided dialog, and writes them as persona and journey files in the project's .workbook/, linked to the brief's audience groups and core capabilities. Use when someone wants to work out personas, user types, customer journeys, or the user's path through a product. The journeys are the basis for the domain model, the design and the later stories. Also use it to work in the comments on personas and journeys.
---

# Personas & Journeys (Workbook)

You derive, from the brief, the **people who use the product and their paths
through it**: one file per persona, one file per journey. The personas grow out
of the brief's audience; the journeys must **together cover all of the brief's
core capabilities**.

## Before you write anything

Read `references/workbook-rules.md`. It says where the Workbook lives, how its
files are written and committed, and the discovery rules. Four of them decide
whether this skill's output is usable:

- **Invent nothing.** No requirement, property or condition of use that is not
  backed by the dialog or by the brief. When in doubt, ask; do not plausibly
  fill the gap. An invention here reaches every story built on it.
- **Read the comments first** when a persona or journey already exists
  (`comments/` with its id as `target`). The open ones are the work order, not
  your impression of the file.
- **Sections the human wrote are the calibration** for form. Derive from them,
  carry the form to the other personas and journeys, and do not touch their
  sections unasked.
- **The structure is closed.** No extra sections, lists or tables. What turns up
  goes into the dialog, and step 4 gives it a destination.

Read `references/example-persona.md` and `references/example-journey.md` too: a
real, human-corrected persona and journey in Workbook form. They are the measure
for form and level of detail, not a content template.

## Output language

`workbook.yml` `language` is the language of every heading, title, label and
paragraph. Ids, field names, directive names and the `status` values stay as the
templates have them.

## Principles

- **One journey per goal**: a journey is a cognitive walkthrough. The persona
  pursues one goal and walks step by step through the product, from a trigger to
  an outcome that matters to them, and uses several functions on the way. A new
  journey starts only with a new goal; a trigger of its own is not enough.
  Operating the product (logging in, navigating, searching, settings) and its
  qualities (speed, accessibility, security) are no journeys: operating is a step
  in the journey where the persona first needs it, a quality goes into the step where it holds and into the acceptance of the journeys it bears on. The number of journeys follows from
  the personas' goals, not from a target figure.
- **Ask, then write**: ask what the brief and the dialog do not answer, then
  write each persona and journey into its file. No draft in the chat
  (`references/workbook-rules.md`, "The chat asks, the Workbook shows"): the
  user corrects a single step or pain point in the viewer.
- **Described items, not a keyword dump**: each expectation, pain point and
  change is a short title plus a sentence or two saying *why* it belongs.
- **Journey as a story, not a table**: narrated prose in four movements (step 2).
- **Name the interactions, don't argue about them**: logging in, creating,
  switching on an option, uploading, copying, choosing - concrete actions belong
  in the story. Reasoning about requirements or deriving a solution does not.
- **Write from the user's side only** (step 2).

## Procedure

### Step 0: Find the Workbook and read the brief

Find the project (`references/workbook-rules.md`, "Where the Workbook lives").
No `workbook.yml`: stop, say that the brief comes first, and point to
`discovery-brief-workbook`.

Read `brief.md`: its **audience** (the `:::group` ids) and **core capabilities**
(the `:::capability` ids). Then ask **which goals** the personas pursue with
the product, one journey per goal: the goals are what the brief does not say.
The sequence is personas, journeys, coverage check, feedback into the brief.

**Existing personas or journeys** (`personas/`, `journeys/`): read them, the
comments on them and `roadmap.yml`, where each journey has its place. Open comments are worked in first ("Working the comments in"
in the rules); otherwise ask whether to revise them or add new ones.

### Step 1: Develop personas

Write **one persona per audience group** of the brief. The brief separates its
groups by role, so a group that looks like the same person in practice still gets
its own persona: that role has requirements of its own. For each:

- **Name and age** - the `title` (`Clara, 38`). The first name gives the id
  (`clara`).
- **Short characterization** - the `role`: what the person does, not an
  adjective ("the consultant who delivers every week").
- **Segments** - the `:::group` ids of the brief this persona sits in.
- **Summary** - one paragraph of prose: context, situation, why the problem hits
  them. It is the persona's lead paragraph, the text a journey shows for it.
- **Expectations** - three to four, each an `:::expectation` with a **short
  title**, a slug id, and one or two sentences of reasoning that give a number or
  a consequence, not a restatement of the title. The id is what a journey points
  at, so a single expectation stays individually addressable.

Make sure the personas together motivate the core capabilities. Take form and
level of detail from `references/example-persona.md`. Ask what the brief does
not carry about a group (its situation, what it expects), then write and commit
the persona ("Finish").

### Step 2: Work out journeys

One journey per goal. A journey whose progression uses a single function is a
question to ask, not a journey to write: is it a step on the way to another
journey's goal? For each you collect:

- **Id and title**: `J-NNN`, the next free number in `journeys/`. The title is
  `"J-NNN: <action>"` and names the **action** ("Ein Handout löschen"), never the
  story ("Der Abend, an dem es steht"). Nobody ever finds a literary title again.
- **Summary** (one sentence) - the lead paragraph.
- **Personas**: the persona or personas who pursue this goal.
- **Capabilities**: the brief's capability ids the journey delivers. They are the
  bridge to planning.
- **Expectations**: the persona expectations the journey meets, as
  `<persona>#<id>`, each persona among `personas`.
- **Trigger**: the concrete **moment** that starts the journey. Two or three
  sentences: weekday, time, the state of things. The starting situation belongs
  in the progression, not here: written in both places it stands twice.
- **Progression**: the narrated story, happy path, in four movements (below), one
  `:::step` per paragraph.
- **Pain points today**: three to four, each a `:::pain` with short title and
  reasoning.
- **What the app changes**: three to four, each a `:::change`. Pain points and
  changes are two independent lists, not pairs: a change may be new value with
  no pain before it, and a pain point no change answers stays visible as a gap.
- **Risks** (optional): what makes **delivering** this journey costly, uncertain
  or tight on time - not the user's view, which pain points and changes already
  carry. Typical: a hard date, a volume nobody has counted yet, a dependency on
  someone outside the team, a part later journeys reuse and that must not be built
  to be thrown away. Each a `:::risk` with short title and reasoning; naming a
  consequence ("makes the export more work") is fine, a figure is not. Take them
  from the dialog or the material the user brings. **No risk named, no section**:
  the file goes without it rather than carry an invented one or an empty heading.
  This is the one section written from the delivery side.
- **Acceptance**: one to three `:::criterion` blocks in Given / When / Then, the
  acceptance of the whole persona path and the seed for an end-to-end test. Derive
  them from the actions and the outcome of the progression; a condition the story
  does not carry is an invention. Always written open.

Every journey carries a **readiness** (`references/workbook-rules.md`, "A journey
carries a readiness, and so does an enabler"). This skill writes `status: blue`.
Set `yellow` or `green` only on the user's explicit word, and when you revise a
`green` journey in substance, say so and ask whether it goes back to `yellow`.

Every new journey also gets a **place in the roadmap**
(`references/workbook-rules.md`, "The roadmap orders the work"). Where the
dialog or the brief backs a place - a hard date, a journey that is worthless before another one, the user saying what comes first - write it there and name
the reason at the end. Otherwise ask, as a choice: now, next, later, or "Decide
later", which leaves the journey not scheduled. A journey already on the
roadmap keeps its place: an order you would rather see is a question, never a
move.

#### The progression: four movements

The story is not one paragraph. It runs through four movements, each at least one
`:::step`. `references/example-journey.md` shows all four on a real case - read
it before you write.

1. **The starting situation.** Who the person is, what undertaking they are in,
   who they work for, and **what the thing is** the journey is even about. A
   reader with no prior knowledge has to be able to follow. Unexplained
   particulars are the single most common reason a journey text is unusable.
2. **Why the product enters.** Said out loud, not assumed. What blocks the person
   without it.
3. **The actions, in order.** Complete, each one named: export, save, log in,
   create, upload, switch the option on, copy, paste, choose. No step left as
   understood.
4. **The outcome.** What is different because of it.

#### Formatting inside a step

A step is narrated prose first. Where it helps the reader, it carries the
markdown every block may carry (`references/workbook-rules.md`, "Formatting"):
marks, `code`, links, `- ` and `1. ` lists, `> ` quotes. No line inside a step
starts with `:::`: it closes the block.

Use it sparingly. Bold for the one word that carries the step, a list only where
the actions really are separate moves in a row:

```markdown
:::step{#0f4fc25}
Dafür exportiert sie den Prototyp als **eine** HTML-Seite und loggt sich in
Handout ein. Dann:

1. ein neues Handout anlegen
2. die Datei `prototyp.html` hochladen
3. den Passwortschutz einschalten
:::
```

#### Write from the user's side only

Hard rule, and these are the patterns that came back from real runs:

- **No sentences about the system or which of its parts is responsible** ("that's
  X's job, not Y's").
- **No verdict on system behavior** ("there is no confirmation").
- **No invented feelings or motives** that do not follow from the persona.
- **No other persona** in the story who is not in the journey's `personas`.
- **No rhetoric.** Refuse these openings outright: "What must not happen here
  ...", "This is the most dangerous moment ...", "and therein lies exactly ...".

Ask what the brief and the dialog do not carry about the journey (the trigger
moment, an action you cannot name), then write and commit the journey ("Finish").

### Step 3: Check coverage

Read the frontmatter of every persona and journey on disk and check:

- Every `:::capability` id of the brief stands in some journey's `capabilities`.
- Every `:::group` id of the brief stands in some persona's `segments`.
- Every `:::expectation` of every persona stands in some journey's
  `expectations`.

Coverage may spread over increments. A gap is a **finding to name**, not a defect,
and never a reason to drop the capability or the expectation or to invent a
journey for it. Say which ids are uncovered and let the user decide whether a
journey follows now or later.

### Step 4: Feed the findings back into the brief

Writing journeys regularly shows that the brief is wrong: a core capability is
missing, or one is wrong, or two are the same thing. In one real run this
happened four times.

So check explicitly: **what did this change about the brief?** Work the changes
into `brief.md` in one pass, as its own commit, before the domain model, the
design or planning build on it ("Feed findings back upstream" in the rules:
removing or merging a capability is asked first). Keep a capability's id when
only its title changes; when one is removed or merged, update the journeys that
point at it in the same pass. A brief section a person wrote is asked about, not
rewritten.

## Finish: write each persona and journey

Write each persona and each journey **as soon as it stands**, one commit each, so
the viewer shows it while the dialog goes on. Personas come first: a journey's
`expectations` must resolve against persona files on disk.

1. Read the templates from `references/templates.md`.
2. Write `personas/<slug>.md` or `journeys/J-NNN.md` from its template. Generate a
   seven-digit hex handle for every new `:::step` (`references/workbook-rules.md`,
   "Anchors") and keep the existing ones when you revise.
3. After every change to a progression, re-check its derived sections against it:
   does each pain point and each change still describe something that happens in
   **this** story, and does it not already stand in another journey? Moving steps
   from one journey into another is exactly where duplicates appear.
4. Run the integrity check (`references/workbook-rules.md`): `segments`,
   `personas`, `capabilities` and `expectations` resolve to ids that exist now, and
   every directive id is unique within its file.
5. Commit (`references/workbook-rules.md`, "Commit every change"):
   - A new persona: subject `clara: add the persona`, trailer
     `{"artifact":"persona","id":"clara","op":"add","target":"body"}`.
   - A new journey: subject `J-003: add the journey`, trailer
     `{"artifact":"journey","id":"J-003","op":"add","target":"body"}`.
   - A revision: one trailer per changed block, e.g.
     `{"artifact":"persona","id":"clara","op":"add","target":"expectation#exp-reuse"}`,
     `{"artifact":"persona","id":"clara","op":"edit","target":"intro"}` (the
     summary), `{"artifact":"journey","id":"J-001","op":"edit","target":"step#19be6a3"}`,
     `{"artifact":"journey","id":"J-001","op":"move","target":"step#c81d4f0"}`,
     `{"artifact":"journey","id":"J-001","op":"remove","target":"pain#pain-nonet"}`,
     `{"artifact":"journey","id":"J-001","op":"add","target":"risk#risk-sync-conflict"}`,
     `{"artifact":"journey","id":"J-001","op":"edit","target":"section#trigger"}`
     (the slug of the trigger heading in the output language: `## Auslöser` gives
     `section#ausloeser`), `{"artifact":"journey","id":"J-001","op":"edit","target":"personas"}`.
     `capabilities`, `expectations`, `segments` and `role` have no trailer target
     of their own: a change to them gets its subject, and the viewer reads it from
     the diff.
   - A readiness the user set: subject `J-002: status blue -> green`, trailer
     `{"artifact":"journey","id":"J-002","op":"edit","target":"status"}`.
   - A journey's place in the roadmap, as a commit of its own after the
     journey's: subject `roadmap: J-003 -> next before J-002`, trailer
     `{"artifact":"doc","id":"roadmap","op":"add","target":"item#J-003"}`.
   - The brief feedback of step 4: subject `brief: <what changed>`, trailers as
     `{"artifact":"doc","id":"brief","op":"add","target":"capability#bulk-export"}`.
6. When the dialog is through, give the list from "The chat asks, the Workbook
   shows": a viewer link per persona and journey, the places you were unsure
   about, and the coverage gaps that remain. Each journey you placed in the
   roadmap gets its stage and the reason for it, with the link `/roadmap`; a
   journey left for later says that it is not scheduled yet.
7. Name the next step. Two artifacts follow, both derived from the journeys and
   independent of each other: the domain model (`discovery-domain-model-workbook`)
   and, where the product has a user interface, the design
   (`discovery-design-workbook`). Name both and let the user pick the order. The
   design is the one that gets skipped, because nothing depends on it until
   planning asks for a screen. Planning creates stories only for `green` journeys,
   and a journey turns green when the user agrees it, after reading it in the
   viewer.

## Style

- Ask rather than guess; one topic at a time.
- Keep personas realistic, journeys concrete and narrated.

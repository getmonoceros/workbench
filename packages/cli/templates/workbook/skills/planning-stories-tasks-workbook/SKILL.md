---
name: planning-stories-tasks-workbook
description: 'Derives the backlog - stories and tasks for the journeys, enablers and their tasks for the work no journey owns - from the discovery (brief, journeys, personas, domain model, technical brief, design) through a guided dialog, and writes them as files into the project''s .workbook/. Use this skill when someone wants to turn requirements into a backlog, stories, or tasks, plan a project, or slice work for implementation. Goal: every story promises a function and carries everything needed to deliver it. Also use it to file a bug against a done story or task, and to work in the comments on stories, enablers, tasks and bugs.'
---

# Planning: Stories, Enablers & Tasks (Workbook)

You derive the backlog from the discovery and write it into the **Workbook**. The
journeys give the direction; the backlog is their translation into work. A story
hangs directly under its journey, a task under its journey or its enabler, a bug
under the done story or task it breaks: there is no epic.

## Before you write anything

Read `references/workbook-rules.md`. It says where the Workbook lives, how its
files are written and committed, and the discovery rules. These decide whether
this skill's output is usable:

- **Invent nothing.** No requirement, property or condition of use that is not
  backed by the dialog or by an upstream artifact. When in doubt, ask; do not
  plausibly fill the gap.
- **Comments are the work order** when a work item already exists. Read every
  comment whose `target` is that story, enabler or task before you revise it,
  not your impression of the file.
- **Sections the human wrote are the calibration** for form, and they are not
  touched unasked. Propose a change and wait.
- **No commercial internals**: no estimates, no story points, no effort figures.

Findings that touch an upstream artifact do not get carried forward silently:
name them and work them in first ("Feed findings back upstream").

This skill is the only one that writes the **content** of a work item ("Work
items are written by one skill only"). Moving a `status` along the board and
ticking a criterion done are the development flow's, not this skill's.

## What follows this skill

The backlog is the last discovery artifact, and the build starts next. A new
repository has neither a README nor agent instructions, so everything that holds
for every task would otherwise be repeated in every story: the conventions, the
domain vocabulary, where decisions go, the flow around the board. Name the
**project files** (`handoff-project-files-workbook`) when you finish, so they are
written once instead of story by story.

## What a story is

**A story promises a function, and contains everything needed so that the named
persona can carry it out on the running system afterwards.** Whatever is missing
for that belongs in the story: schema, endpoint, view, migration,
configuration. And nothing belongs in it that only a later story needs. How the
function gets delivered is not the story's subject.

This is the rule the whole skill hangs on. Everything below serves it.

**The test, before you write a story down:** if this story were the last one
implemented before a demo, what could the persona do afterwards that they could
not do before? If there is no answer, it is not a story.

**No infrastructure stories.** Infrastructure is a consequence of a promised
function, never the subject of one. There is no project-scaffold story, no
database-schema story, no design-system story, no application-shell story. The
scaffold arrives with the first function. The schema arrives with the first
function that lists something. The design tokens arrive with the first screen,
in the amount that screen needs. Anything built ahead of a function is a guess,
and it gets corrected later at full price.

**No walking skeleton, no special first story.** A story with a special role is
exactly the one that gets split by layer again next time. Every story is the
same kind of thing.

**Early stories are bigger, and that is fine.** The first function pays for
everything that does not exist yet. Do not split it to make it smaller: a small
story that delivers nothing is worse than a large one that delivers something.
The size drops on its own from the second story onward.

The first story with code also carries the **boundary check** the technical
brief names for the internal structure, when there is more than one subject
area. It is not a story of its own: it arrives with the first function, like
the scaffold. **A project that already has code** has no first story left: the
next story carries the check, and its notes name the existing violations it has
to fix, or to record in the check as known exceptions so that nothing new gets
past it.

**Own the whole promise.** If the title promises X, the story owns every part
of X. "Replace a publication at the same address" owns the caching that makes
the new version actually appear. "Protect a publication with a password" owns
the page where the recipient types it in. A later story that repairs a promise
made earlier is proof that the earlier one was cut too thin.

## What a task is

**A task is work with no direct benefit for a persona**: deployment, a pipeline,
a data takeover, repository settings. It is no story, because no persona can do
anything new afterwards, and it never gets a made-up persona. A task hangs under the first journey in the roadmap that needs the work; later journeys build on it, and the
order takes care of that. Only a task that belongs to no journey hangs under an
enabler.

## What a bug is

**A bug is the running system departing from an acceptance criterion of a story
or task that is already done** (its `status` is the last `board` value). It
hangs under exactly that story or task and names the criterion it breaks. Two
things are no bug: a function nobody has built yet is a new story, and a wish
that changed is a revision of the story. A fault found while a story is still
being built is no bug either: the story is not done yet.

## What an enabler is

Not all work belongs to a journey. An **enabler** is a journey's sibling: a
self-contained, larger block of work that belongs to no journey and delivers no
function a persona uses, but makes one possible. Its work items are **tasks**:
an enabler has no persona, so its work is no user story. Four kinds: `exploration` (answer questions that belong together before building; the result is a decision in the technical brief), `architecture` (a
foundation several functions build on), `infrastructure` (the development and operating environment, where no journey needs it),
`compliance` (a legal or regulatory obligation).

**Technical work stays in a journey, as its stories and tasks.** Work becomes
an enabler only when both hold:

- it belongs to no journey: its result is not a step on any persona's path (an
  answered question, a met obligation), or it changes something underneath
  existing journeys without changing any persona path (a re-platforming);
- it is a block of several tasks. An enabler with a single task is a task under
  the journey that needs it.

"Several journeys need it" is no reason for an enabler: the work is a task under
the first journey that needs it, and the order does the rest. Nor does the test
bring the foundation story back: the schema, the shell and the tokens still
arrive with the first function that needs them. Keep the set of enablers small.

## Output language

Write every title, heading, paragraph and criterion in the Workbook's language:
`workbook.yml` `language`. The ids, field names, directive names, `kind` values,
readiness values and board values stay as the template has them. See
[`references/templates.md`](references/templates.md).

## Procedure

### Step 0: Read the discovery

Find the project (`references/workbook-rules.md`, "Where the Workbook lives").
No `workbook.yml`: stop. The brief comes first, with `discovery-brief-workbook`.

Read `workbook.yml` (the language and the `board`), `brief.md`, `personas/`,
`journeys/`, `domain-model.yml`, `technical-brief.md`, `design.md`,
`roadmap.yml`, and the existing `enablers/`, `stories/` and `tasks/`. Planning needs both branches of
the chain. A missing domain model, technical brief or design: name it with its
skill (`discovery-domain-model-workbook`, `discovery-tech-frame-workbook`,
`discovery-design-workbook`) and go on only on the user's word.

Sort the journeys and enablers **by readiness** (their `status`): that says what
this run will create, and name it in a line or two. If the user says one is up
for agreement or agreed, set its `status` to `yellow` or `green` (a one-field
commit, see the Finish) and go on. Never on your own judgement.

Open comments on a story, enabler or task are worked in first ("Working the
comments in" in the rules).

The **domain model is the reference for every story that touches data**: entity
names, attributes, states. Take them from there verbatim instead of inventing
your own, so the schema pieces that grow story by story fit together. It is a
reference, not a build order: there is still no schema story, and the schema
arrives with the first function that needs it.

**Existing backlog / second pass**: a journey's stories are the files in
`stories/` whose `parent` is that journey (`grep -l '^parent: J-001$'
stories/*.md`), a journey's or an enabler's tasks the files in `tasks/` whose
`parent` is it.
Revise and extend those, no duplicates. **A work item left over** - its journey
or enabler went back to `blue`, or is gone, so its `parent` resolves to nothing
or to work that is no longer agreed: tell the user, with its id. **Never delete
it yourself**: whether it goes is the team's call.

### Step 1: Readiness decides what this run creates

| Readiness | Journey | Enabler |
|---|---|---|
| `blue` | nothing; name it, it has not been put up for agreement | nothing |
| `yellow` | nothing yet: the journey itself stands for its work, as the epic did | nothing yet: the enabler stands for its work |
| `green` | its stories and tasks | its tasks |

A yellow journey is visible on the board as it is; its stories follow once it is
green, because a story cut from details still being agreed gets rewritten.

A story that serves two journeys hangs in the journey where the persona
**triggers** the function: that journey is its one `parent`. The other journey is
a link in the story's business context, never a second parent.

### Step 2: Enablers

Walk the technical brief's open points and decisions, the journeys' risks, and
what the stories of green journeys turned up. For each candidate, apply the
enabler test above and say why both bullets hold. An **actionable open point**
(set a config, mount a realm, fix a port) is not an enabler: it goes into the
story whose function needs it, and becomes a task under that journey only if no
function needs it. A real **question** blocking how a journey's stories get cut
is a task under that journey; several questions that belong together and to no
journey are an `exploration`, with their `:::open` ids in `decisions`.

Write each enabler with its kind, its reason and its scope, one commit each, and
say why the test holds in the list at the end. A new enabler is
written `blue`. It goes into the roadmap **right before the first journey that
needs it**, in that journey's stage (`references/workbook-rules.md`, "The
roadmap orders the work"); that the journey needs it is the stated reason. When
no journey on the roadmap needs it yet, ask where it goes, with "Decide later"
among the options. Its tasks follow once the user says it is agreed (`green`), in
this run or a later one. An exploration's tasks end in
the decision recorded in the technical brief: the `:::open` becomes a
`:::decision` with the same id ("Anchors" in the rules).

### Step 3: Cut the stories

Per **green** journey, cut as many stories as the journey needs, and the tasks
for the work in it that brings no persona anything new. Cut along the function,
never along the layer. "Upload endpoint" plus "upload screen" is one
story, not two. No list of cuts in the chat (`references/workbook-rules.md`, "The
chat asks, the Workbook shows"): the stories go into their files, and the user
comments on a cut in the viewer.

Each story has these parts (exact layout in
[`references/templates.md`](references/templates.md)):

1. **Frontmatter**: the journey as `parent`, the first `board` value as `status`,
   the `personas` who carry the function out, the `subjectArea` whose entities
   the story changes (with one area, that one), and `design`: the `:::screen` in
   the design the persona operates. Every story a person operates changes or
   uses a screen, so `design` is the norm, not the exception. If you want to
   leave it out, check first whether the story is really a story. If the design
   has no screen for it yet, say so to the user rather than dropping the field
   silently, and feed it to the design as a finding.
2. **Lead**: "As a {persona} I want {capability}, so that {value}." The
   capability is what the persona can do afterwards, not what gets built.
3. **Business context**: a few sentences on the need behind it (**not** a
   one-sentence reference). A further journey the story touches is a link here.
4. **Implementation notes**: a plan as a list, everything needed to deliver the
   promise, across all layers (schema and migration, endpoint, view,
   integrations, edge cases, test level). One overarching list, **not** a wall of
   prose. The technical brief decisions it builds on as links. A story that
   changes entities of two subject areas is a hint: either it is two functions,
   or one area changes its own data at the other's request. Say which, here.
   Every **risk** on the journey goes into the notes of the stories it bears on,
   said as what it means for this story: built to be reused, the volume kept
   configurable, the date that sets its place in the order.
5. **Acceptance criteria**: one `:::criterion` per criterion, Given/When/Then,
   written open. From the persona's viewpoint: what they do and what they then
   see. "The address appears with a copy button", not "the response contains the
   address". Test levels belong in the implementation notes, not here.

A **task** has the same shape without a persona: a lead (what it does and why),
its context, implementation notes, and acceptance criteria that say what is true
once it is done. Its `parent` is the journey or the enabler it belongs to.

**A journey that ends up with a single story** is a question to ask before you
write it: is it a journey at all, or a step on the way to another journey's
goal? Name it to the user; merging journeys is the journeys skill's work
(`discovery-personas-journeys-workbook`), not this one's.

### Step 4: Self-check every story

Before you write the stories, answer for each one:

1. What can the persona do afterwards that they could not do before? One
   sentence. No answer means it is not a story: fold it into the story that
   needs it, or, when it brings no persona anything, make it a task.
2. Does any part of it exist only for a later story? Take it out.
3. Is any part of the promise in the title missing? Pull it in.
4. Does it depend on a sibling story landing first? Then the cut is horizontal.
   Re-cut.

Fix what the pass turns up before writing, and name what it changed in the list
at the end.

### Step 5: Order

The order of the work is the roadmap (`roadmap.yml`, "The roadmap orders the
work" in the rules): journeys and enablers, stage by stage. Stories and tasks
follow their parent's place; within one parent, give the new files their ids in
the order they are built.

**No roadmap yet**: write it, as the first order of the whole backlog. Order the
journeys and enablers by value and dependency: journeys interleave when one
journey's function is worthless without another's (a link nobody can open is
not a delivered function), a hard date among a journey's risks weighs in, and
an enabler comes before the first journey that needs it. Nothing is placed yet,
so nothing is moved: write each place as its own commit, and name the order and
its reasons in the list at the end.

**A roadmap exists**: place only what this run created (the new enablers, see
step 2) and leave every other entry where it is. Where value or dependency
argues for another order, or a journey is still not scheduled, ask, one entry
at a time, and move or place it only on a yes.

## Filing a bug

A bug comes up while the product is used or tested, not in a planning run. When
someone reports one:

1. Find the story or task whose acceptance criterion the system no longer meets,
   and the criterion itself. Its `status` must be the last `board` value. If it
   is not done, there is no bug: say so, and the fault goes into the work on
   that story or task. If no criterion covers the behaviour, there is no bug
   either: it is a new story or a revision, and you say which.
2. Ask what the dialog does not carry: what the person did, what they saw, and
   what they expected.
3. Write `bugs/B-NNN.md` from the template: the lead says what goes wrong, the
   steps say how to reproduce it, and the acceptance criterion says what holds
   again once it is fixed. Its `parent` is the story or task, its `criterion`
   the broken criterion's id.

The story or task itself stays as it is: it was done, and its criterion is still
the right one.

## Finish: write the work items

1. Read the templates from `references/templates.md`.
2. Write each file with the next free id per prefix (read the directory first):
   `enablers/E-NNN.md`, `stories/S-NNN.md`, `tasks/T-NNN.md`, `bugs/B-NNN.md`.
3. Run the integrity check (`references/workbook-rules.md`), and for these files
   in particular:
   - a story's `parent` is a file in `journeys/`, a task's `parent` a file in
     `journeys/` or `enablers/`, a bug's `parent` a done file in `stories/` or
     `tasks/`, and its `criterion` a `:::criterion` id in that file;
   - every id in `personas` is a file in `personas/`;
   - `subjectArea` is a `subjectAreas[].name` in `domain-model.yml`;
   - `design` is a `:::screen` id in `design.md`;
   - every id in an enabler's `decisions` is a `:::decision` or `:::open` in
     `technical-brief.md`, every id in its `capabilities` a `:::capability` in
     the brief;
   - every `status` of a story, task or bug is one of `workbook.yml` `board`, every
     criterion is written open.
4. Commit (`references/workbook-rules.md`, "Commit every change"), one commit per
   work item:
   - A story: subject `S-012: add the story`, trailer
     `{"artifact":"story","id":"S-012","op":"add","target":"body"}`.
   - An enabler: subject `E-002: add the enabler`, trailer
     `{"artifact":"enabler","id":"E-002","op":"add","target":"body"}`. A task, under
     a green journey or enabler: `T-004: add the task`, trailer
     `{"artifact":"task","id":"T-004","op":"add","target":"body"}`.
   - A bug: subject `B-001: add the bug`, trailer
     `{"artifact":"bug","id":"B-001","op":"add","target":"body"}`.
   - A revision: subject `S-013: <what changed>`, one trailer per changed block,
     e.g. `{"artifact":"story","id":"S-013","op":"add","target":"criterion#export-gesperrt"}`,
     `{"artifact":"story","id":"S-013","op":"edit","target":"intro"}` for the
     lead, `{"artifact":"story","id":"S-013","op":"edit","target":"parent"}` for a
     story moved to another journey.
   - A readiness the user set: subject `J-003: status yellow -> green`, trailer
     `{"artifact":"journey","id":"J-003","op":"edit","target":"status"}`.
   - A place in the roadmap, one commit each: subject
     `roadmap: E-003 -> now before J-002`, trailer
     `{"artifact":"doc","id":"roadmap","op":"add","target":"item#E-003"}`; a
     move the user agreed to is `"op":"move"`.
   - A comment's `status` only as the rules say ("Comments are the work order").
5. Give the list from "The chat asks, the Workbook shows": a viewer link per
   work item, in roadmap order, the cuts you were unsure about, and any work
   item left over. Each place you wrote in the roadmap gets its reason, with the
   link `/roadmap`.
6. Name the next step: the project files (`handoff-project-files-workbook`).
   Where a journey or enabler is still yellow, say that its stories or tasks
   follow with this skill once it is agreed.

## What each work item points at

| Work item | Frontmatter | Links in the prose |
|---|---|---|
| Enabler | `capabilities` (optional), `decisions` | journeys it matters for, in the lead |
| Story | `parent`, `personas`, `subjectArea`, `design` | a further journey (business context), technical brief decisions (notes) |
| Task | `parent` | technical brief decisions, sibling tasks (context) |
| Bug | `parent`, `criterion` | the story's or task's criterion, in the lead |

The story carries its context **deliberately itself**, so whoever gets only the
story - an agent like Claude Code, or a human - knows from it for whom and why,
what to do, and where to look for details. That persona and journey recur across
sibling stories is intended: self-containment beats deduplication.

## Verification & `/goal`

The acceptance criteria are the basis for checking. During implementation the
agent runs under `/goal` with "the acceptance criteria of S-012 are met, tests
and build green" - derived from the criteria, not a separate field. Whether it
*looks* like the design screen is checked by a separate preview or human step.

## Style

- Ask rather than guess, one topic at a time.
- Write everything a reader sees in the Workbook's language.

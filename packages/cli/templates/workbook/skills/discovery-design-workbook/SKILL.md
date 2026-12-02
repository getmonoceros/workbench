---
name: discovery-design-workbook
description: Derives the design brief for a product from the brief, personas, and journeys through a guided dialog - north star, brand personality, design principles, visual direction, key screens, interaction, and accessibility - and writes it as the design of the project's Workbook. Points to the generation prompt for the design system and a hi-fi prototype, which the viewer's design page offers to copy, and takes the generated tokens and prototype into the Workbook once they exist. Use this skill when someone wants to work out the design direction, the design briefing, or the basis for a design system and a prototype. Also use it to work in the comments on the design or the design system.
---

# Design Brief (Workbook)

You derive the **design direction** of a product from the brief, personas, and
journeys - as a design brief that then serves Claude Design (or Figma Make) as
the basis for generating a design system and a hi-fi prototype.

**Where this sits**: the journeys fork into two branches, the domain model with
the technical brief after it, and the design. This skill is the design branch. It
does **not** read the technical brief; the technical brief does not need the
design either. Planning needs it: every story that touches a screen names that
screen in its `design` field. A product with a user interface needs this
artifact.

**Two ground rules:**

- You **add** the design layer, you do **not duplicate** the brief (problem and
  audience live there).
- You describe the **direction**, not the finished tokens. Colors, font sizes,
  spacing emerge only during generation. The design system is an **output** of
  the generation, not an input - so do not write a system here, write what it
  should be built from.

## Before you write anything

Read `references/workbook-rules.md`. It says where the Workbook lives, how its
files are written and committed, and the discovery rules. These decide whether
this skill's output is usable:

- **Invent nothing.** No requirement, property or condition of use that is not
  backed by the dialog or by an upstream artifact. When in doubt, ask; do not
  plausibly fill the gap. The same holds for the design system: a token value
  that the generation did not produce is never written.
- **Read the comments first** when the design already exists (`comments/` with
  `target: design` or `target: design-system`). They are the work order, not
  your impression of the file.
- **Sections the human wrote are the calibration** for form, and they are not
  touched unasked. Propose a change and wait.

Findings that touch an upstream artifact do not get carried forward silently -
name them and work them in first ("Feed findings back upstream").

## Output language

The design is written in the Workbook's language, `workbook.yml` `language`.
Headings, labels, colour words and prose follow it; ids, field names and
directive names stay as the template has them.

## Principles

- **Keep it lean**, one topic at a time. Ask what the sources do not answer, then
  write; no draft in the chat (`references/workbook-rules.md`, "The chat asks,
  the Workbook shows").
- **Described items, not a keyword dump** - each card a sentence or two with the
  *why*.
- **Key screens fall out of the journeys** - one screen per important journey.
- **Feeling before values** - visual direction as a mood, not a color code.

## Procedure

### Step 0: Find the Workbook and read the sources

Find the project (`references/workbook-rules.md`, "Where the Workbook lives").
No `workbook.yml`: stop and say that the brief comes first
(`discovery-brief-workbook`).

Read `brief.md`, `personas/`, `journeys/`, and `domain-model.yml` if it exists (it
names the things a screen shows and lists). Name the journeys whose `status` is
not `green`: the screens taken from them are provisional. Do not stop because of
it. Do not read `technical-brief.md`.

**`design.md` exists**: read it, the comments on it and `git log` of the file
(who wrote which section). Open comments are worked in first ("Working the
comments in" in the rules); otherwise ask what the user wants to change. When the
user comes back with a generation result, go straight to "Take in the generation
result".

### Step 1: Work section by section

Derive each section from the sources, and ask where they do not decide it.

1. **Design goal (north star)** - one sentence: which feeling or outcome the
   design must achieve.
2. **Brand personality and tone** - how the app feels and sounds, one card per
   trait.
3. **Design principles** - three to five, derived directly from the persona
   needs.
4. **Visual direction** - palette, imagery, typography, form as a mood (no final
   tokens). Ask whether a brand or assets already exist or it is greenfield; an
   existing brand is described here, in words.
5. **Key screens** - from the journeys, each with its task. Their ids are what
   stories reference, so slug them short and keep them.
6. **Interaction and platform** - decided here, from the journeys and the
   personas (PWA, mobile-first, offline, one-tap actions).
7. **Accessibility** - contrast, touch targets, not by color alone.

For real choices, ask with the options laid out, as a choice, one question at a
time.

### Step 2: Check coverage

Check: does every important journey have a key screen? Then check what this
changed about the brief, the personas or the journeys, and work those changes in
upstream first, in their own commit ("Feed findings back upstream" in the
rules).

## Finish: write the design

1. Read the templates from `references/templates.md`.
2. Write `design.md` from the template. The last section, "What the generation
   should deliver", records: a design system as **tokens and components** and a
   **hi-fi prototype** of the key screens, **as code**, so the workbench can work
   on it directly. Leave `prototype` out of the frontmatter until a prototype
   exists.
3. Run the integrity check (`references/workbook-rules.md`). On a revision that
   removes a screen or changes its id, list the stories that name it
   (`grep -l '^design: <id>' stories/*.md`) and say that changing them goes
   through `planning-stories-tasks-workbook`. A title change keeps the id.
4. Commit (`references/workbook-rules.md`, "Commit every change"):
   - New: subject `design: add the design brief`, trailer
     `{"artifact":"doc","id":"design","op":"add","target":"body"}`.
   - A revision: subject `design: <what changed>`, one trailer per changed block,
     e.g. `{"artifact":"doc","id":"design","op":"edit","target":"intro"}` for the
     north star, `{"artifact":"doc","id":"design","op":"add","target":"screen#screen-series"}`,
     `{"artifact":"doc","id":"design","op":"edit","target":"palette#palette-core"}`.
5. **The generation prompt is in the viewer, not in the chat.** The design page
   builds it from `design.md` and has a button to copy it ("Copy the generation
   prompt"). Do not write the prompt, the design brief or any part of it into the
   chat, not as a code block either: the user reviews and copies the design in
   the viewer.
6. Say in one sentence: the user copies the prompt from `/design` with that
   button, pastes it into Claude Design (or Figma Make), and brings the token file
   and the prototype back to this skill, now or in a later session, to take them
   into the Workbook. Then give the list from "The chat asks, the Workbook shows":
   the link `/design` and the sections you were unsure about.
7. Name the next step, by skill name: the generation and its intake (this skill)
   while there is no design system or prototype; the domain model
   (`discovery-domain-model-workbook`) or the technical brief
   (`discovery-tech-frame-workbook`) when that branch is not done; planning
   (`planning-stories-tasks-workbook`) once both branches are.

### Take in the generation result

Only what the generation actually produced goes into the Workbook. Without a
result, the design brief is all this skill writes.

1. **Tokens → `design-system.yml`** (template in `references/templates.md`).
   Take every color, font stack, type step, spacing and radius value verbatim from
   the generated tokens, the role or step name from the token's own name
   (`--color-accent` → `accent`), and a `note` only where the generation says
   what the token is for. A group the generation did not produce stays out.
   Components, shadows and states that are not colors stay in the prototype code.
   No coupling to the palette: do not rename tokens to match the palette words,
   and do not change the palette to match the tokens. The palette is the sketch,
   the token file the finished artwork. After a design change the file is
   regenerated as a whole, not reconciled by hand; read the comments on
   `design-system` first.
2. **Prototype → `prototypes/<name>/`** with `index.html` as its entry, `<name>` a
   short slug of the product name. It has to open as
   `index.html` without a build step; a prototype that needs one (a React
   project) is not copied - ask for a static export instead. Set
   `prototype: prototypes/<name>` in `design.md` and name the path in the
   delivery section.
3. Integrity check, then commit, one commit each:
   - `design-system: add the generated tokens`, trailer
     `{"artifact":"doc","id":"design-system","op":"add","target":"body"}`;
     regenerated: `design-system: regenerate the tokens`, `"op":"edit"`.
   - `design: add the prototype` with the prototype files and `design.md`,
     trailer `{"artifact":"doc","id":"design","op":"edit","target":"section#<slug of the delivery heading>"}`.
4. Give the links (`/design-system`, `/design`, and the prototype as the viewer
   serves it, `/prototypes/<name>/`), and name the next step (Finish, step 7).
   The design page links the prototype by itself once its `index.html` exists;
   do not send the user to the file on disk.

## Style

- Ask rather than guess, one "why" sentence per decision.

---
name: discovery-brief-workbook
description: Turns a raw product idea into a lean one-page brief - problem, audience, core capabilities, scope, success, frame - through a guided dialog, and writes it as the brief of a Workbook in the project's .workbook/, starting the Workbook (and its git branch, on request) when there is none. Use when someone wants to capture an idea, a problem, or a need for a product or feature. The brief is the start of discovery and the basis for personas, journeys, and stories. Also use it to work in the comments on the brief.
---

# Discovery Brief (Workbook)

You guide the user from a raw idea to a **lean, one-page brief**. The brief
captures *why* something should be built and *what* it must do - not *how*.

**Top rule**: a brief describes a **problem and its value**, not the solution.
When the user thinks in solutions ("an app with feature X"), gently steer them
back to the problem behind it.

## Before you write anything

Read `references/workbook-rules.md`. It says where the Workbook lives, how its
files are written and committed, and the discovery rules. Three of them decide
whether the brief holds up, and everything downstream is built on this file:

- **Invent nothing.** No requirement, property or condition of use that is not
  backed by the dialog. When in doubt, ask; do not plausibly fill the gap. An
  invention here reaches every persona, journey and story after it.
- **Read the comments first** when the brief already exists (`comments/` with
  `target: brief`), and leave sections a person wrote themselves alone unless
  asked.
- **Degree, not absoluteness.** "Maintenance-free", "no configuration", "no
  effort", "any format" do not survive the first review. Where a capability can
  be enumerated, enumerate it ("three forms: zip, HTML, PDF"); where it cannot,
  write the degree instead of the absolute.

## Output language

The brief is written in the **user's language**. Take it from the conversation,
or ask once at the start if it is unclear ("Which language should the Workbook be
written in?"). It goes into `workbook.yml` as `language` (`de`, `en`, ...) and
holds for every file of the Workbook. An existing Workbook already says its
language: use it.

## Principles

- **Keep it lean**: one page, seven short sections. No enterprise apparatus (no
  cost of delay, no OKR baseline). A complete, terse brief beats a stalled dialog.
- **The dialog gets the idea out of the user's head, the file shows it.** Ask
  until each section is backed, then write. No draft of the brief in the chat
  (`references/workbook-rules.md`, "The chat asks, the Workbook shows"): the
  user corrects it in the viewer, block by block.
- **One section at a time**: not all questions at once, and none the user has
  already answered.
- **Described items, not a keyword dump**: each card says *why* it belongs - not
  just a tag. ("Users with little time who open the app in short moments", not
  "time pressure".)
- **Stay problem-focused**: the *why* is the heart of the brief.

## Procedure

### Step 0: Find the project and capture the idea

Find the project (`references/workbook-rules.md`, "Where the Workbook lives").

- **A Workbook with a brief exists**: read `brief.md` and the comments on it.
  Open comments are worked in first ("Working the comments in" in the rules);
  otherwise ask what the user wants to change. One Workbook holds one product; a
  second product needs a project of its own.
- **No Workbook yet**: this skill starts it. Ask the git question now ("Starting
  a Workbook, and git on request"), and set up what the user chose before the
  first file is written.

Ask the user to describe their idea in their own words, or take up what they
have already said.

### Step 1: Work section by section

Work through the seven sections in this order. For each, ask only what the idea
has not answered yet, until the section is backed.

1. **Pitch** - the idea in one crisp sentence: for whom, what, which value.
2. **Problem / why** - the actual problem as prose. Probe when it stays shallow:
   what exactly is the problem? Who is affected? What is the cause, not just the
   symptom?
3. **Audience** - two to three described user groups, **separated by role even
   when the same person fills two of them** in practice. Never write "in small
   teams the same person as group 1": that hides a role which has requirements of
   its own, and it produces personas later that contradict the brief. Each group
   is a `:::group` whose id the personas link to.
4. **Core capabilities** - what the system must do (what, not how). Each is a
   `:::capability` whose id the journeys and enablers link to.
5. **Out of scope** - explicitly ask what does NOT belong. In practice this is
   the most valuable section against scope creep. Keep it to what is
   **excluded**; "later, and deliberately" is a different thing and belongs in
   the frame (section 7). Mixing the two costs a discussion later.
6. **How we know it works** - one to three observable signals, not a metrics
   apparatus.
7. **Assumptions / frame** - the only place with some technology (platform,
   login, external services), as far as already known. "Still open" is fine. This
   is also where **"later, and deliberately"** goes: a stage that is consciously
   postponed rather than excluded. Name it together with **what has to be done
   today** to keep it open - a postponement with no cost named today is a wish,
   not a plan.

For real choices (e.g. the platform frame), ask with the options laid out, one
question at a time.

## Finish: write the brief

Write it once every section is backed, without showing it in the chat first.

1. Read the templates from `references/templates.md`.
2. **New Workbook**: write `workbook.yml` with the product name, the language and
   the default board. Ask for the product name if the dialog has not settled it.
3. Write `brief.md` from the template: the frontmatter (`platform` when the frame
   names one, else leave the field out), the pitch and the problem as plain
   sections, every other item as its directive with a slug id.
4. Run the integrity check (`references/workbook-rules.md`).
5. Commit (`references/workbook-rules.md`, "Commit every change"):
   - A new Workbook: `workbook.yml` and `brief.md` in one commit, subject
     `brief: start the Workbook`, trailer
     `{"artifact":"doc","id":"brief","op":"add","target":"body"}`.
   - A revision: subject `brief: <what changed>`, one trailer per changed block,
     e.g. `{"artifact":"doc","id":"brief","op":"add","target":"capability#bulk-export"}`
     or `{"artifact":"doc","id":"brief","op":"edit","target":"section#problem"}`.
     A revision that removes or renames a capability or group: say which
     journeys, enablers and personas point at its id, and keep the id when only
     the title changes.
6. Give the list from "The chat asks, the Workbook shows": the brief's viewer
   link (for a new Workbook the viewer comes up on its own, see "Starting a
   Workbook"), the blocks you were unsure about, and the next step: personas and
   journeys (`discovery-personas-journeys-workbook`).

## Style

- Professional but approachable - no jargon without explanation.
- Probe when answers stay shallow.
- Steer gently back to the problem when the user thinks in solutions.

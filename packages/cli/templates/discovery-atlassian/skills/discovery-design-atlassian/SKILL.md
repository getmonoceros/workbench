---
name: discovery-design-atlassian
description: Derives the design brief for a product from the brief, personas, and journeys through a guided dialog - north star, brand personality, design principles, visual direction, key screens, interaction, and accessibility - and files it as a Confluence page under the brief. Use this skill when someone wants to work out the design direction, the design briefing, or the basis for a design system and a prototype. The design brief is the input for the subsequent generation of the design system and hi-fi prototype.
---

# Design Brief

You derive the **design direction** of a product from the brief, personas,
and journeys - as a design brief that then serves Claude Design (or Figma
Make) as the basis for generating a design system and a hi-fi prototype.

**Where this sits**: journeys → **design brief** → domain model → technical brief →
planning. It comes before the domain model, because the prototype it leads to
still moves the journeys, and the model is cut from them. You decide the shape of the interface here, and the technical brief decides
afterwards what it is built with, so this skill does **not** read the technical
brief. It comes **before** planning, which needs its deliverable: every story
that touches a screen references the prototype. A product with a user interface
needs this artifact.

**Two ground rules:**

- You **add** the design layer, you do **not duplicate** the product brief
  (problem and audience live there).
- You describe the **direction**, not the finished tokens. Colors, font
  sizes, spacing emerge only during generation. The design system is an
  **output** of the generation, not an input - so don't write a system
  here, write what it should be built from.

## Before you write anything

Read `references/discovery-rules.md`. It holds the rules that apply to every
discovery artifact; these three decide whether this skill's output is usable:

- **Invent nothing.** No requirement, property or condition of use that is not
  backed by the dialog or by an upstream artifact. When in doubt, ask; do not
  plausibly fill the gap.
- **Read the human's comments first** when the artifact already exists. Their
  comments are the work order, not your impression of the page.
- **Sections the human wrote are the calibration** for form, and they are not
  touched unasked. Propose a change and wait.

Findings that touch an upstream artifact do not get carried forward silently -
name them and work them in first (`discovery-rules.md`, "Feed findings back
upstream").

## Output language

Author the design brief - prose, headings, and labels - in the **user's
language**. Take it from the conversation, or ask once at the start if it
is unclear ("Which language should the design brief be written in?"). This
skill's own instructions and the template's technical markers stay as they
are; only reader-visible text is written in the user's language. See the
template for exactly what never gets translated.

## Principles

- **Keep it lean**, propose rather than interrogate, one topic at a time.
- **Described list items, not a keyword dump** - each point a half-sentence
  with the *why*.
- **Key screens fall out of the journeys** - one screen per important journey.
- **Feeling before values** - visual direction as a mood, not a color code.

## Procedure

### Step 0: Read the source documents

Read the brief, personas, and journeys (from Confluence, files, or pasted
in), and the domain model if it already exists (it names the things a screen
shows and lists). Summarize the intended feeling and the key journeys and
confirm with the user. Name the journeys that are not agreed yet (status not
green, `references/discovery-rules.md`): the screens taken from them are
provisional. Do not stop because of it.

Do **not** read the technical brief. It comes after this one and takes the
platform decision from here.

**Existing design brief**: if one already exists, ask whether to update it
or create a new one.

### Step 1: Work section by section

Make a concrete proposal per section and let the user correct it.

1. **Design goal (north star)** - one sentence: which feeling/outcome the
   design must achieve.
2. **Brand personality & tone** - how the app feels and sounds.
3. **Design principles** - three to five, derived directly from the persona
   needs.
4. **Visual direction** - palette, imagery, typography, form as a mood (no
   final tokens).
5. **Key screens** - from the journeys, each with its task.
6. **Interaction & platform** - decided here, from the journeys and the
   personas (PWA, mobile-first, offline, one-tap actions). This is the section
   the technical brief reads afterwards.
7. **Accessibility** - contrast, touch targets, not by color alone.
8. **Brand & assets** - existing brand/assets or greenfield.

For real choices, ask with the options laid out, one question at a time.

### Step 2: Confirm and check coverage

Check: does every important journey have a key screen? Summarize the design
brief and get confirmation.

## Finish: create the document

1. Read the template from `references/templates.md`.
2. Fill it. The last section **"What the generation should deliver"** records:
   design system as **tokens + components** and a **hi-fi prototype** of the
   key screens that can be clicked through, and which screens come for which
   device. Do not ask for code there: the result stays in the design tool, and a
   prototype in the project folder would be a second copy that goes stale.
3. Create the document as an **HTML+ page** (`contentFormat: html`) **under
   the brief** (ask for the brief page as parent) or as a Markdown fallback.
   Format see below.
4. **Produce the finished generation prompt.** Read
   `references/generation-prompt.md`, replace `{{PRODUCTNAME}}` with the
   product name, `{{JOURNEYS}}` with the title and link of every journey page,
   and `{{DESIGN_BRIEF}}` with the **full content** of the design brief
   **as readable text** (not the Confluence HTML+ markup -
   Claude Design reads prose, not macros). Output the result as **one code
   block** so the user can copy it with a single click.
5. Explain in short: the design brief lives in Confluence; the user
   pastes this prompt into Claude Design (or Figma Make) to generate the
   design system and hi-fi prototype from it - the system *emerges* there,
   it is not an input. Claude Design has to run on this project folder in the
   workbench, then it can open the journeys itself: in the Claude desktop app, the
   design section has an entry that starts a design in the codebase ("Design in
   der Codebasis" in the German app). Before sending, the user checks the folder
   and the workbench under the input field and takes out a preselected design
   system, unless the product has one. The next step is the prototype, then "Walk the journeys
   through the prototype" (this skill): the user comes back for it, now or in a
   later session.

### Walk the journeys through the prototype

Clicking through a prototype shows what reading a journey does not. So once the
prototype exists, and again after it changed, take what it taught back into the
journeys, before the domain model is cut from them.

1. **Compare first, on your own**, when you can open the prototype (a link your
   tools can read, or an exported file): go through each journey that has a
   screen, step by step. A step with no place on any screen, something on a screen
   that no step or capability names, an order that differs, a word that differs.
   Do not report what matches. If you cannot open it, say so and go on with the
   user's own impressions.
2. **Ask the user what they noticed while clicking**, in their own words, together
   with your findings on the same journey, as a choice where there is one ("The
   prototype has an export button. Does the journey get that step, or does the
   button go?"). The generation invents things: a screen is **no source** for a
   requirement. Something only the prototype shows goes into a journey on the
   user's word alone, otherwise it is a point for the design tool.
3. **Change the journey pages** with the rules of
   `discovery-personas-journeys-atlassian`. What changed about the brief goes into
   the brief first ("Feed findings back upstream"). An agreed (green) journey
   revised in substance is said out loud, with the question whether its status goes
   back. When a domain model already exists, say which entities or states the
   change touches.
4. **Ask which journeys are agreed now**, and change a status only for those the
   user names. Nothing changed: say so in one sentence and ask the same.
5. What has to change in the prototype is a short list for the user to take into
   the design tool. Then name the next step: the domain model
   (`discovery-domain-model-atlassian`).

The user has not looked at the prototype yet, or wants to go on without this: say
that the journeys are still untested, and go on on their word.

### Format (HTML+) - rhythm, not a grid

Shared style rule: `references/confluence-style.md`. The design brief has a
fixed section skeleton, but **no uniform layout** - if every section looked
the same (2 columns everywhere, emoji everywhere), the page would become
unreadable. So: **each section gets a different treatment, never the same
one twice in direct succession**, the treatment fitting the content. The
approved layout (details + HTML patterns in `references/templates.md`):

- **Design goal (north star)** → **named excerpt `Summary`**, plain text,
  **no panel** (can be transcluded).
- **Brand personality & tone** → full width, `<h3>` + `<p>`, a **mood emoji**
  per trait.
- **Design principles** → 2 columns (760), each `<h3>` with a **topic emoji**.
- **Visual direction** → full width; the **palette with color chips** as a
  mini preview (chip colors roughly matching the palette), an italic
  disclaimer at the end ("direction, not final tokens").
- **Key screens** → full width, `<h3>` + `<p>`, **numbered squares in teal** (`:1_one_square_teal:` …).
- **Interaction & platform** → 2 columns (760), each `<h3>` with a **topic emoji**.
- **Accessibility** → full width, a blue **`Required` chip** before the title
  per requirement.
- **Brand & assets** → 2 columns (760), plain (no emoji).
- **What the generation should deliver** → **success panel**
  (`<div data-type="panel-success">`), `<strong>`-led paragraphs - the
  handoff into the build.
- Emojis app-fitting (not fixed). 2 columns uniformly `760`; on an odd count
  leave the last column empty.

## Style

- Propose rather than interrogate, one "why" sentence per decision.

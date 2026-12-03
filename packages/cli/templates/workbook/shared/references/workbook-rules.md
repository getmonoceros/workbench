# Workbook rules: what holds for every skill

These rules hold for every Workbook artifact - brief, persona, journey, domain
model, design, technical brief, enabler, story, task, bug - and for every revision of
one. The first part says where a Workbook lives and how its files are written and
committed. The second part carries the discovery rules, each paid for by a defect
in a real run.

The storage format is the Workbook schema that ships with the viewer
(`docs/schema.md` in the viewer's repository). The templates in each skill's
`references/templates.md` follow it field by field. When a template and your
memory of the format disagree, the template wins.

## Where the Workbook lives

A Workbook is the directory `projects/<project>/.workbook/`, one per project, and
one product per Workbook. Every path below is relative to the workspace root, the
directory that holds `projects/`.

Find the project before you read or write anything:

1. Run `pwd`. If the path has a `projects/<project>/` segment, that is the
   project.
2. Otherwise list `projects/*/`. One directory: take it and say so. Several: ask
   which one, as a choice, and name the ones that already have a `.workbook/`.
   None: ask for the project's name (a lower-case slug) and create
   `projects/<name>/`.

`projects/<project>/.workbook/workbook.yml` exists: the Workbook exists, work in
it. It does not: only the brief skill starts a Workbook. Every other skill stops
there and says that the brief comes first.

## Starting a Workbook, and git on request

The brief skill creates the Workbook. Before it writes the first file, ask, as a
choice: "Should I set up git for the Workbook? The viewer needs it for its writes,
its history and its sync." with the options "Set up git (recommended)" and "Only
write the files".

Set up git means, in this order:

1. The project is a git repository, or becomes one:
   `git -C projects/<project> rev-parse --git-dir`, and if that fails,
   `git -C projects/<project> init -b main`.
2. The project has an identity to commit with:
   `git -C projects/<project> config user.name` and `user.email`. Missing: ask the
   user for name and email and set them with `git -C projects/<project> config`,
   never `--global`.
3. The orphan branch `workbook`, unless it exists already
   (`git -C projects/<project> rev-parse -q --verify refs/heads/workbook`). It is
   made from an empty root commit, which works on every git version and in a
   repository without any commit yet:

   ```sh
   cd projects/<project>
   tree=$(git hash-object -t tree /dev/null)
   root=$(git commit-tree "$tree" -m "chore: start the Workbook")
   git branch workbook "$root"
   ```

4. The worktree, with a plain `git worktree add` and no `--relative-paths`:
   `git -C projects/<project> worktree add .workbook workbook`.
5. The ignore entry on the project's own branch: add the line `/.workbook/` to
   `projects/<project>/.gitignore` when it is not there. Do not commit that file:
   it belongs to the project's code, and committing on that branch is the user's
   call. Say that it is changed.

"Only write the files": create `projects/<project>/.workbook/` as a plain
directory and write the files there. Every later commit step is then skipped, and
the skill says once that the viewer cannot write or show a history until git is
set up.

The first content commit (the brief and `workbook.yml`) is the brief skill's. A
new Workbook gets its viewer on its own within a few seconds, without an `apply`,
at `http://<workbench>-workbook-<project>.localhost` (`/` in a nested project
path becomes `-`; the port is the one the addresses in `AGENTS.md` use).
`<workbench>` is the directory under `/workspaces/`. Give the user that address
when the Workbook was just created. If it does not answer, `monoceros status
<workbench>` on the host catches up.

## The files

- **One file per entity, the filename is the id.** `brief.md`, `design.md`,
  `technical-brief.md`, `domain-model.yml`, `design-system.yml`, `roadmap.yml`,
  `personas/<slug>.md`, `journeys/J-001.md`, `enablers/E-001.md`,
  `stories/S-001.md`, `tasks/T-001.md`, `bugs/B-001.md`, `comments/<ts>-<hex>.md`. Nothing else
  goes into the tree.
- **Ids.** Journeys `J-NNN`, enablers `E-NNN`, stories `S-NNN`, tasks `T-NNN`, bugs `B-NNN`,
  three digits, the next free number per prefix (read the directory first). A
  persona's id is a lower-case slug of its first name (`clara`). An id is never
  reused and never renamed in passing: the id is the link target.
- **Frontmatter is the index, the body the content.** Every `.md` file opens with
  YAML frontmatter: `id`, `type`, `title`, `owner`, then the type's own fields as
  the template gives them. The YAML singletons carry `type` and `owner` at the
  top level. The title of a journey, enabler, story, task and bug starts with its id:
  `"J-001: Ein Programmheft erstellen"`, quoted because of the colon.
- **Owner.** Every entity has an `owner`, the handle of the person who
  consolidates its comments. The handle is the first word of
  `git config user.name`, lower-cased (`Thorsten Kamann` gives `thorsten`). Use
  it unless the user names someone else; ask once when there is no git identity.
- **Output language.** `workbook.yml` `language` (a code: `de`, `en`, ...) is the
  language of every heading, title and paragraph. The ids, the field names, the
  directive names, the anchors of plain sections and the `status` values stay as
  the template has them.
- **Section order is fixed.** The `##` sections of a type come in the order the
  template gives, with headings in the output language. The viewer finds a plain
  section by its position (a journey's first prose section is the trigger, an
  enabler's first the reason and second the scope), so a missing or extra section
  shifts every one after it.

### Directives

The structured blocks are directives, written exactly like this:

```markdown
:::pain[Jede Änderung heißt neu setzen]{#pain-relayout}
Verschiebt sich ein Programmpunkt, rutscht im Textprogramm alles.
:::
```

- **Label first, then the attributes.** `:::kind[Label]{#id}`. The other order
  (`:::kind{#id}[Label]`) leaves the label as raw text and the card never forms.
- The opening line stands alone, the body has at least one line, and the closing
  `:::` stands alone on its line.
- **No nesting.** A directive body holds prose and the markdown below
  ("Formatting"), never another `:::` block.
- **Only the names of the vocabulary**: `group`, `capability`, `exclusion`,
  `signal`, `frame` (brief); `expectation` (persona); `step`, `pain`, `change`,
  `risk`, `criterion` (journey); `risk`, `criterion` (enabler); `criterion` (story,
  task, bug); `trait`, `principle`, `palette`, `screen`, `requirement` (design); `part`,
  `decision`, `constraint`, `convention`, `open` (technical brief).
- A design screen names the artboards or frames that show it after the id, once
  the design is linked: `:::screen[Title]{#id frames="Aufgabenliste, Aufgabenliste-Mobil"}`.
- An acceptance criterion carries its done flag after the id:
  `:::criterion[Title]{#id}` while open, `:::criterion[Title]{#id done}` when met.
  A new criterion is always written open; ticking it is the development flow's
  business.

### Formatting

Every text you write into a Workbook file is markdown the viewer renders, with
the same small set a comment carries, and nothing beyond it.

**Inside a block** - every directive body: a capability, a pain point, a
principle, a screen, a step, a risk, a criterion, a decision, an open point:

- `**bold**`, `*italic*`, `<u>underline</u>`, `~~strike~~`
- `` `code` `` for a file name, a value on screen, a command
- `[text](/journeys/J-001)` for a link: a path in the viewer (see "References
  point upstream only"), or http(s) and mailto
- `- ` and `1. ` lists, one item per line; an indented line continues the item
- `> ` for a quote, such as what a message or a screen says
- a fenced code block

**In prose outside a block** - a section's paragraphs, a lead paragraph or pitch,
and the prose fields of `domain-model.yml`: the marks, `` `code` `` and links
only. A list or a quote there stays plain text; it belongs in a block.

A blank line starts a new paragraph; a single line break inside a paragraph is
only a wrap. Headings inside a block, tables, images and any other HTML stay plain
text in the viewer, so leave them out. No line inside a block starts with `:::`:
it closes the block.

Use it sparingly: bold for the one word that carries the sentence, a list only
where the items really are separate.

### Anchors

- **A speaking slug, authored once and kept.** Every directive with a title gets
  an id slugged from the title, in the output language: lower-case ASCII, words
  joined by `-`, `ä` → `ae`, `ö` → `oe`, `ü` → `ue`, `ß` → `ss`, other accents
  dropped (`Jede Änderung heißt neu setzen` → `jede-aenderung-heisst-neu-setzen`,
  or a shorter `pain-relayout`). Unique within its file.
- **Kept through rewording.** When a title changes, the id stays, even if it then
  drifts from the title. Comments and refs point at it.
- **Journey steps get a generated hex handle**, seven lower-case hex digits
  (`:::step{#a3f91c2}`), unique within the journey, made once and kept with its
  paragraph through edits and moves. Generate one with
  `node -e "console.log(require('crypto').randomBytes(4).toString('hex').slice(0,7))"`
  or `openssl rand -hex 4 | cut -c1-7`. A step has no label.
- **Settling an open point keeps its id.** When an exploration answers a
  `:::open[...]{#id}` in the technical brief, that block becomes
  `:::decision[...]{#id}` with the same id, so every enabler that points at it
  stays valid.

### References point upstream only

A ref is an id in the frontmatter of the more-derived entity, pointing at the
less-derived one. The reverse is never stored; the viewer derives it.

| On      | Field          | Points at                                             |
| ------- | -------------- | ----------------------------------------------------- |
| persona | `segments`     | `:::group` ids in the brief                           |
| journey | `personas`     | persona ids                                           |
| journey | `capabilities` | `:::capability` ids in the brief                      |
| journey | `expectations` | `<persona>#<expectation id>`, persona in `personas`   |
| enabler | `capabilities` | `:::capability` ids in the brief (optional)           |
| enabler | `decisions`    | `:::decision` or `:::open` ids in the technical brief |
| story   | `parent`       | one journey                                           |
| story   | `personas`     | persona ids                                           |
| story   | `subjectArea`  | a subject area name in the domain model               |
| story   | `design`       | a `:::screen` id in the design (optional)             |
| task    | `parent`       | one journey or one enabler                            |
| bug     | `parent`       | one story or one task, already done                   |
| bug     | `criterion`    | the `:::criterion` id in the parent it breaks         |

So: a persona carries no list of its journeys, a journey none of its stories or tasks,
an enabler none of its tasks, a story or task none of its bugs, the brief none of anything. A story moved to another
journey is a one-field edit in the story.

A mention of another entity in prose is a link by the viewer's route, never an
edge: `[J-001](/journeys/J-001)`, `[E-002](/enablers/E-002)`,
`[S-012](/stories/S-012)`, `[T-003](/tasks/T-003)`, `[B-001](/bugs/B-001)`, `[Clara](/personas/clara)`,
`[Offline arbeiten](/brief#offline-sync)`, `[Technical Brief](/technical-brief)`.

## Commit every change

The viewer and you share these files, and the viewer reads its history from git.
So every change you make is committed, at once, one commit per change: an entity
as soon as it is written, a revision of it, a set of comments worked in. An
uncommitted edit holds back every incoming change to that file in the viewer.

```sh
git -C projects/<project>/.workbook add <files>
git -C projects/<project>/.workbook commit -F - <<'EOF'
J-003: add the journey

Workbook-Change: {"artifact":"journey","id":"J-003","op":"add","target":"body"}
Workbook-Agent: Claude Code
EOF
```

- **Subject**: `<id>: <what changed>`, in English, short. A change that only fixes
  wording, a typo or formatting starts with `docs:` (`docs: J-003: fix a typo`):
  that is the marker the viewer uses to leave it out of the last meaningful
  change. Use it only for changes that leave the meaning as it was.
- **One `Workbook-Change:` trailer per changed block**, each a one-line JSON
  object, after a blank line, at the end of the message:
  - `artifact`: `journey`, `enabler`, `story`, `task`, `bug`, `persona`, `comment`, or
    `doc` for the single files, with the doc key as `id`: `brief`,
    `technical-brief`, `design`, `domain`, `design-system`, `roadmap`.
  - `id`: the entity's id; a comment's file stem.
  - `op`: `edit`, `add`, `remove` or `move`.
  - `target`: `title`, `status`, `owner`, `parent`, `personas`, `body` (the whole
    entity, for a new file), `intro` (the prose before the first heading),
    `section#<slug of the heading>` (a plain section, slugged the same way as an
    anchor: `## Auslöser` → `section#ausloeser`) or `<directive>#<id>`
    (`pain#pain-relayout`, `step#a3f91c2`, `criterion#crit-add`). A roadmap
    entry is `item#<id>` (`item#J-004`).
  - No values and no titles in the trailer: the files hold them.
- **One `Workbook-Agent:` trailer on every commit you make**, with the name of the
  coding agent you are (`Claude Code`, `OpenCode`, `GitHub Copilot`). You commit
  under the user's git identity, so without it the viewer tells the user "you
  changed J-003" for a change they never made; with it, it says "your agent
  changed J-003". It goes with the `Workbook-Change:` trailers at the end.
- A new file gets one trailer with `"op":"add","target":"body"`. A changed file
  gets one per block you added, edited, removed or moved, and none for a block you
  did not touch.
- Never amend, rebase or force anything on the `workbook` branch, and never push:
  the viewer's sync does that.

Without git ("Only write the files"), skip this section.

## The chat asks, the Workbook shows

The user reviews what you write in the viewer, where they can answer a single
step, pain point or capability with a comment on exactly that block. In a chat
they cannot: a reply to a persona pasted into the chat answers all of it or none
of it. So the content goes into the Workbook, and the chat carries the questions.

- **The chat is for questions only**: what the Workbook and the dialog do not
  answer and you cannot derive. Which goals the personas pursue, a gap in the
  material, a decision between real alternatives. One at a time, as a choice
  where there are options.
- **Never a draft in the chat.** Do not show a persona, a journey, a section, a
  model or a list of stories in the chat, and do not ask the user to confirm
  content before you write it. Do not paraphrase finished content back for an
  okay. Content goes into its file.
- **Write each entity as soon as it stands**, one commit each ("Commit every
  change"), so the viewer shows it while the dialog goes on. A new journey or
  enabler is written `blue`: written, nobody has looked at it yet.
- **Unsure is not unbacked.** A fact the material does not carry is still a
  question ("Invent nothing"). A judgement you made on backed material - where
  one goal ends and the next begins, which group an expectation belongs to, a
  wording that reads the dialog one way - is written, and named at the end.
- **What a person wrote is still asked about.** A change to a section a person
  wrote is a question, not an edit ("Sections the human wrote are the
  calibration").

**At the end, a short list**, in the user's language:

1. One line per entity you wrote or changed, with its viewer link: the address
   from "Starting a Workbook" plus the route, `/brief`, `/personas/<id>`,
   `/journeys/<id>`, `/enablers/<id>`, `/stories/<id>`, `/tasks/<id>`, `/bugs/<id>`,
   `/domain`, `/design`, `/design-system`, `/technical-brief` or `/roadmap`. A block on a
   page is its id after `#`: `/journeys/J-003#pain-relayout`.
2. The places where you were unsure, each with its link and one clause on why, so
   the user looks at those first.
3. The next step.

The user answers in the viewer, with comments, and the next run works them in.

## Comments are the work order

Comments are files in `comments/`, one per comment:

```yaml
type: comment
target: J-001 # the entity id, or domain-model / design-system
anchor: pain-relayout # a directive id or a plain section's anchor, optional
replyTo: 2026-11-19T0910-7c1d # optional
author: mara
date: 2026-11-19
status: open # open | merged | discarded
```

Before you revise an entity, read every comment whose `target` is that entity:
the open ones are the work order, the merged and discarded ones and the replies
often carry the decision. Work from them, not from your own impression of the
file.

- **Never edit or delete a comment file's body**: it is its author's.
- **The `status` is the owner's.** After you worked comments in, ask once,
  listing them, which to mark merged (or discarded). Only when the user is the
  entity's `owner` and says yes, set `status: merged` and commit it, one trailer
  per comment:
  `{"artifact":"comment","id":"<file stem>","op":"edit","target":"status"}`.
  Otherwise say that the owner marks it in the viewer.
- **You do not write comments.** A comment always has a human author.

**Working the comments in.** When the user says to work the comments in, or a
run starts on an artifact that has open comments, read the open ones on the
artifacts this skill writes and revise the files from them before anything new.
Each entity's revision is a commit of its own, one trailer per block it changed.
Then give the list from "The chat asks, the Workbook shows", one line per
comment: its link, what you changed, or why you did not follow it. Then ask the
merged question above.

## Before every commit: the integrity check

The viewer lists a file it cannot read and shows every ref that resolves to
nothing. Check the files you wrote before you commit:

- The frontmatter is valid YAML between two `---` lines, with every field the
  template marks as required. A title or value with `: ` in it is quoted.
- Every directive opens with `:::name[Label]{#id}` (a step: `:::step{#hex}`) and
  closes with `:::` alone on a line. `grep -nE '^:::[a-z]+\{#[^}]*\}\[' <file>`
  prints nothing (that is the wrong order). Inside a block no line starts with
  `:::`, not even in a list or a code block of a journey step: it closes the block.
- Every ref in the table above resolves to an id that exists now, in the files on
  disk: read the brief's capability and group ids, the personas' expectation ids,
  the technical brief's decision and open ids, the domain model's subject areas
  and the design's screen ids before you write a ref to one.
- A story's, task's or bug's `status` is one of `workbook.yml` `board`.
- A bug's `parent` is a story or task in the last `board` state, and its
  `criterion` is a `:::criterion` id in that parent.
- Every directive id is unique within its file.
- Every id in `roadmap.yml` is a file in `journeys/` or `enablers/`, and no id
  stands in it twice, across all three stages.

## Discovery rules

### Invent nothing

Never write a requirement, a property, or a condition of use into an artifact
that is not backed by the dialog or by an upstream artifact. When in doubt, ask.
Do not plausibly fill the gap.

This is the most expensive failure mode, because an invention in the brief
reaches every artifact built on it. Inventions observed in a single run: an
address that could be read aloud over the phone, handing the password over by
phone, an expiry date, a proof of origin on the password screen, quotation marks
around expectation titles, and an entire command-line application.

Plausible is not the test. Backed is.

### A choice stands in the question

When you ask the user to choose (between options, a name, a yes or no), put the
options into the question itself: the text the question dialog shows. Never
write them as a message just before the question. Some agents draw the dialog
over the text above it, and the user is then asked to pick from something they
cannot see.

A proposal too long for a question is content: write it into its file and name
it at the end ("The chat asks, the Workbook shows").

### No commercial internals

Workbook files carry **no prices, no estimates, no effort figures**, and no
statement about what is priced and what is not. Dates and the business goal of an
increment are fine. So is naming a consequence in words - "this makes the export
more work" is a finding, not a figure. A Workbook lives in the project's
repository, which a customer may read. When the material a skill reads contains
figures (an estimate, an offer), take the content from it and leave the figures
behind.

### Sections the human wrote are the calibration

Where a person has written a section themselves (the git log of the file shows
who), that section defines the form: sentence length, level of detail, tone, how
much gets spelled out. Derive the form from it and carry it to the other entities
of the same type, instead of producing variants of your own.

Do not touch their sections unasked. Propose a change and wait.

### The structure is closed

The sections and directives of a template are complete. No extra sections, lists
or tables, however useful they look while writing. What turns up while writing - a
missing requirement, an open decision, a contradiction - goes into the dialog with
the human, not into the file. The next rule gives it a destination.

### Feed findings back upstream

Writing an artifact regularly exposes that an upstream one is wrong: the brief is
missing a core capability, or has one that is wrong, or has two that are the same
thing. In one run this happened four times.

So after the coverage check, check explicitly: **what did this change about the
brief?** Work the changes into the upstream artifact in one pass (its own
commit), name them in the list at the end, and only then build the downstream
artifacts on it. Adding or rewording is written; taking away or merging what the
user stated is a decision, and asked first. A finding you carry forward silently
becomes a defect in every file after it.

### Derived sections go stale

Sections derived from a narrative - pain points today, what the app changes - are
written once and stop being true the moment the narrative changes. Observed: after
one flow moved into a journey of its own, the same two points stood in two
journeys, one of them with no connection to its own story.

After every change to a narrative, check its derived sections against it: does
each point still describe something that happens in **this** story, and does it
not already stand in another journey?

### A linked design is checked at the start

The design lives in its tool (Claude Design, Figma) and changes there, in a
session of its own that the Workbook never hears from. So every skill, whatever
it works on, checks it once at the start of its run as soon as `design.md`
carries a link in `prototype` (`https://…`, not a `prototypes/` folder):

1. Read the design's current version through the tool for its source: the
   Artifact tool for a Claude Design artifact (a file listing reports it), the
   workbench's `figma` MCP server for Figma. Compare it with `version` in
   `design-system.yml`. Where the tool reports no version, compare the artboards
   or frames it lists with the `frames` of the screens in `design.md`.
2. The same: say nothing, go on.
3. Different: ask the user once, before your own work, whether the design brief
   and the design system should take in the new state. On a yes, the update runs
   first: `discovery-design-workbook`, "After a change in the tool" (start that
   skill for it when you are another one), then your own task. On a no, go on
   and do not ask again in this run.
4. The tool does not open (no sign-in, no connector): say so in one sentence,
   with the link, and go on. The check never blocks the skill's own work.

### Where each artifact sits

The whole chain, so any skill can say what comes next instead of leaving the user
to guess:

```
brief
  → personas & journeys
      ├─ domain model → technical brief
      └─ design
  → planning (enablers, stories, tasks), once both branches are done
      → project files (README, CLAUDE.md / AGENTS.md), the handoff into the build
```

The technical brief hangs off the **domain model only**. The journeys fork into two
branches that never meet, neither waits for the other, and planning is the only
thing that needs both.

- The **domain model** feeds the storage decision in the technical brief: what has
  to be stored decides which storage, not the other way round.
- The **design** feeds the generation of the design system and the prototype. The
  technical brief does **not** need it. Planning does: a story that touches a
  screen names it in `design`.

**Name the next step when you finish.** Where two artifacts are open, name both
and let the user pick. The design is the one that gets forgotten, because nothing
depends on it until planning asks for a screen: a product with a user interface
needs it.

### Work items are written by one skill only

**Creating a story, enabler, task or bug, or changing what it says, goes through the
planning skill (`planning-stories-tasks-workbook`). Never directly, from any skill
and from any agent.**

That skill owns the shape of the backlog: a story that promises a function and
carries everything needed to deliver it, an enabler only where the test for one
holds. A work item written beside it obeys none of that, and nothing catches it
later.

The line runs between the **content** of a work item and its **progress**:

- Through the skill: creating it, its title, its text, its acceptance criteria,
  its `parent`, splitting one into two.
- Not through the skill, because it is the development flow's own business:
  moving the `status` along the board, ticking a criterion done, changing the
  `owner`. A person does those in the viewer; the agent that builds a story
  does them as a one-field commit of its own (`S-012: status Ready -> In
Progress`, trailer `{"artifact":"story","id":"S-012","op":"edit","target":"status"}`).

### A journey carries a readiness, and so does an enabler

A journey's `status` (and an enabler's) is its readiness, one of three values.
In the dialog, call them by the names the viewer shows, in the Workbook's
language, never by the colour and never with a word from the board ("in
progress", "ready", "done"): readiness says how far the journey is worked out,
not whether it is being built.

| Value    | Viewer name (en / de)            | Means                                                                            | Planning creates                                                             |
| -------- | -------------------------------- | -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `blue`   | Draft / Entwurf                  | Written, nobody has looked at it yet. Every journey starts here.                 | nothing                                                                      |
| `yellow` | Scope defined / Umfang definiert | A human put it up for agreement: the goal and the scope stand, details are open. | nothing yet: the journey itself stands for its work, as the epic did in Jira |
| `green`  | Agreed / Abgestimmt              | Agreed.                                                                          | its stories and tasks                                                        |

- **A skill writes `blue`** when it creates a journey or an enabler. It sets
  `yellow` or `green` only on the user's explicit word in the dialog ("J-003 is
  agreed"), never on its own judgement. The viewer sets it too, with a click.
- **A `green` journey revised in substance** - a new step, another capability - is
  said out loud, with the question whether it goes back to `yellow`. A wording fix
  is not.
- **No other document carries a readiness.** The brief, the domain model, the
  design and the technical brief exist once per product and are reopened on
  purpose when a finding is fed back upstream. The domain model and the design
  name the journeys that are not `green` when they summarize their sources - what
  they take from those is provisional - and carry on.

### The roadmap orders the work

`roadmap.yml` is the one order of journeys and enablers: the viewer sorts every
list by it, and the build takes its next story from it. Three fixed stages,
`now`, `next` and `later`, each an ordered list of ids. No releases, no dates.

```yaml
type: roadmap
owner: thorsten
now:
  - E-002
  - J-001
next:
  - J-002
later: []
```

One id per line; an empty stage is `[]`. A journey or enabler the file does not
list is **not scheduled**: it follows the stages, journeys first, then enablers,
each by number. A skill that places an entry and finds no `roadmap.yml` writes
it, with the three stages and the user's handle as `owner`.

- **A new entry gets a place with a stated reason, or a question.** The skill
  that creates a journey or an enabler places it when the dialog or the material
  backs a place (a hard date, a dependency, the user's own word), writes it, and
  names the reason in the list at the end. Without a backed reason, ask, as a
  choice: the stages, plus "Decide later". "Decide later" leaves it not
  scheduled, and nothing is written.
- **An existing entry is never moved without asking.** Whoever placed it, a
  person in the viewer or an earlier run, placed it on purpose. When this run
  suggests another order, ask, naming the entry, its place now and the place you
  propose, and move it only on a yes. A new entry goes in around the others; it
  never pushes one of them into another stage.
- **One commit per placement**, touching only the lines of that entry: subject
  `roadmap: J-004 -> next before J-002` (or `-> next` at the end of a stage),
  trailer `{"artifact":"doc","id":"roadmap","op":"add","target":"item#J-004"}`.
  `op` is `add` for a first place, `move` for another place, `remove` for taking
  it off the roadmap. Never rewrite the stages you do not change.

### Subject areas grow with the journeys

A subject area (a bounded context) is a part of the domain with its own language
and its own reasons to change. It **owns** its entities: only it creates and
changes them, the others may read them. The domain model cuts the areas, the
technical brief decides what each becomes in code, planning names the area a story
changes (`subjectArea`), and the project files carry them to the agent that
builds.

- **An area is cut only from journeys that are worked out**: yellow or green. A
  blue journey gets no area, only an open point.
- **Every pass over the domain model may add an area**, and none is settled ahead
  of the journeys that justify it.
- **Each area is a decision, asked one at a time**, never accepted in bulk: its
  name, its purpose and the entities it owns stand in the question.
- **One area is a valid answer** for a small product. Say so rather than inventing
  a cut.
- **No circle between areas.** If A reads from B, B does not read from A.

### Never the em dash

Do not use the em dash character (U+2014) anywhere in what you write. Use a normal
hyphen with a space on each side, a colon, or a restructured sentence. The same
goes for the en dash (U+2013) used as punctuation. This holds for everything the
skills produce: prose, headings, titles, directive labels, YAML values, commit
messages. Text a person wrote themselves is not touched for this.

### Degree, not absoluteness

Absolute promises do not survive the first review, and they damage the credibility
of the whole artifact. "Maintenance-free", "no configuration", "no effort", "any
format" all break on contact.

- Where a capability can be enumerated, **enumerate it**. "Three forms: zip, HTML,
  PDF" is testable and documentable; "any artifact" is not.
- Where it cannot, write the **degree** instead of the absolute: "little
  maintenance and an update you need not fear", not "maintenance-free".

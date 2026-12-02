---
name: handoff-project-files-workbook
description: Writes the files a new repository needs before the build starts, from the finished discovery in the project's Workbook - the README for people, and the agent instructions (CLAUDE.md for Claude Code, AGENTS.md for OpenCode and Copilot) with the stack, the conventions, the domain vocabulary and the development flow that works the stories on the Workbook's board. Splits public from internal content along the project's constellation. Use this skill when someone starts building a project whose discovery is done and the repository is still empty of both, or when the brief, the domain model or the technical brief changed and the files have to follow.
---

# The files a new repository starts with (Workbook)

You write two things, both **derived** from the Workbook and never invented:

- **The README**, for people. What this is, for whom, how to get it running.
- **The agent instructions**, for whichever agent works the repository next:
  `CLAUDE.md` for Claude Code, `AGENTS.md` for opencode. Everything that would
  otherwise be repeated in every single story belongs in there.

They share everything that makes this skill hard - the constellation, the split
between public and internal, the confirmation - and differ only in audience. The
README is read by strangers, the agent instructions by a machine that trusts
them.

**Both files are written in English**, unlike the Workbook, unless the user asks
for their language. They go into the project, where they sit next to the code,
the ADRs and the commit messages, and the README of a public repository is read
by people who never saw the discovery.

## Where this sits

Planning (`planning-stories-tasks-workbook`) is the last discovery step; this is
the handoff into the build. It needs all of the Workbook: the brief, the
personas and journeys, the domain model, the technical brief, the design, and the
stories, enablers and tasks. Run it again whenever the technical brief or the
domain model changes, because a stale guide is worse than none: an agent trusts
it.

**This skill writes nothing into `.workbook/`.** Its files are the project's own
code, on the project's own branch, in `projects/<project>/` beside `.workbook/`.
It does not commit them either: committing on that branch is the user's call.

## Before you write anything

Read `references/workbook-rules.md` and find the project ("Where the Workbook
lives"). Then check what the Workbook holds:

- **No `.workbook/workbook.yml`**: there is no Workbook. Stop and say that
  discovery starts with the brief (`discovery-brief-workbook`).
- **No `technical-brief.md`**: stop. The stack, the conventions and how to get it
  running all come from it, so `discovery-tech-frame-workbook` comes first (and
  `discovery-domain-model-workbook` before that, when the domain model is missing
  too).
- **No `design.md`, or no stories yet**: name the gap and the skill that fills it
  (`discovery-design-workbook`, `planning-stories-tasks-workbook`), and ask, as a
  choice, whether to go on without it. What would have come from it stays out of
  the files; nothing is filled in its place.

Two of the rules decide the outcome here:

- **Invent nothing.** Every line traces back to a Workbook file or to the dialog.
  A convention you made up becomes a convention the whole project follows, and
  nobody will remember it was never agreed.
- **Read what people wrote first.** Open comments on the brief, the domain model
  and the technical brief (`comments/` with `target: brief`, `domain-model`,
  `technical-brief`) say what is not settled yet: a convention with an open
  comment on it is named to the user, not copied as settled. And in an existing
  README or agent file, leave what a person wrote alone (the git log of the file
  shows who).

## Step 0: Which agent, and what is already there

Take the agent from the `monoceros` mapping in the frontmatter of
`technical-brief.md`: `features` with `claude` means `CLAUDE.md`, `opencode` and
`copilot` mean `AGENTS.md`. Claude Code next to one of the others means both
files, with the same content.

If either file already exists, read it and say what you intend to change. Never
overwrite a section a person wrote. A README in particular stops being yours the
moment the project has one: from then on you propose, you do not rewrite.

## Step 1: The constellation, asked once

In a Workbook the discovery and the tracker are one thing: the brief, the
journeys and the board with its stories all live on the `workbook` branch, and
whoever can read that branch can read all of them. So two questions decide what
goes where. Ask them as a choice, in one go, and never assume the answer:

**Is the code public?** and **is the Workbook public** - can people outside the
team read the `workbook` branch?

| Code | Workbook | Where things go |
|---|---|---|
| public | public | one file for the repository, everything in it |
| public | internal | two files; **the flow goes private** |
| private | internal | one file for the repository, everything in it |

If the user describes another case, ask who may read what and split by the same
rule.

The first and the last case are the simple ones: there is nothing to hide from
anyone who can read the repository, so one `CLAUDE.md` in the project root carries
the lot.

The middle one needs the split, and the rule that decides every line is:

**What describes the code is public. What names your instance, your customer or
an internal artifact is not.** The story ids, the `.workbook/` paths, the
viewer's address and its routes, the board, the customer's name: those go into
`.claude/CLAUDE.md` (`.opencode/AGENTS.md` for opencode; Copilot reads
`.claude/CLAUDE.md` too), which is gitignored and machine-local.

And the harder half of the same rule: **no public artifact may point at an
internal one.** Not the README, not the docs, not a comment in the code, not a
commit message. A story id or a quote from a journey in a public repository
leaks what the Workbook holds even when the branch itself stays closed. Add the
private file to `projects/<project>/.gitignore` in the same step, and say in the
public file that internal coordinates exist without naming them.

## Step 2a: The README

Short, and only from the Workbook. A new project's README earns nothing by being
long:

- **Name and one sentence**, from the brief's pitch.
- **The problem and who has it**, two or three sentences from the brief's problem
  and audience. This is the part a stranger reads and the part no generator can
  invent.
- **Status**, honestly: early, and what does not exist yet.
- **Getting it running**: the requirements and the commands, from the technical
  brief. Its `monoceros` mapping gives the `monoceros init` command field by field
  (`template` as `--template`, `languages` as `--with-languages`, `services`,
  `features`, `mcpServers`, `aptPackages`, `repos`, `ports` as their `--with-*`
  flags), then `monoceros apply <name>`. Where the project is not a workbench, the
  plain steps.
- **Configuration**: the environment variables the technical brief names. The
  names, never the values, and never a default that would work in production.
- **License**, only where it is decided. Where it is not, say the gap out loud
  rather than choosing one: nobody may pick a licence on the user's behalf.

**The README is the most public file in the repository**, so the rule about
internal artifacts binds hardest here: no story id, no `.workbook/` path, no
viewer link, no customer name, not even in a "see also".

## Step 2b: The agent instructions

Only what holds for **every** task, and only what is in the Workbook:

- **What the product is**, two sentences from the brief. An agent that knows the
  purpose makes better small decisions.
- **The stack**, from the technical brief: the languages and services of its
  `monoceros` mapping, and from its `:::decision` blocks what the app brings
  itself as a dependency.
- **The cross-cutting conventions**, verbatim from the technical brief's
  `:::convention` blocks: authentication, validation, the error shape, how
  identifiers are formed, migrations instead of an init script.
- **The domain vocabulary**: the entity names from `domain-model.yml` with one
  line each (their `sentence`), in the naming language the model settled on. This
  is what stops every story from inventing its own words.
- **The structure**, when the domain model has more than one subject area: one
  module per area (what the technical brief decided each becomes in code) with
  the entities it `owns`, the direction from `readsFrom`, and the rule that an
  area changes only its own entities. The agent reads this file before every task,
  and the domain model only when a story sends it there; without it the areas stay
  in `domain-model.yml` and never reach the code.
- **Where decisions go**: `docs/adr/`, numbered, and the rule that a recorded
  decision is not reopened.
- **How the work is run**: servers through `monoceros-ctl` and
  `.monoceros/launch.json`, never a bare shell start; the shape of an acceptance
  command, which runs the boundary check from the technical brief where there
  is one.
- **The development flow** - but **only where the Workbook is public**. Where it
  is not, the whole flow goes into the private file (step 3), and this section
  says nothing about it.
- **Who writes work items** - in the same file as the flow, public or private,
  since it is about the same board. The rule is in the next step; it is not
  optional, because this file is the only way the roles ever learn it.
- **Out of scope**, from the brief's `:::exclusion` blocks. The fence saves more
  time than any instruction.

One gap is worth naming rather than filling, and **only where the code is
public**: how contributions from outside are handled is nowhere in the
discovery, not in the brief and not in the technical brief. It is a product
decision, so do not invent one. Say that the file is silent on it until it is
decided, and leave it at that. Where the code is private the question does not
arise and the note does not belong.

Keep it short. Every line an agent has to read before every task costs on every
task, so a sentence that only sometimes applies belongs in the story, not here.

## Step 3: The development flow, proposed and not assumed

This is the most opinionated part of the guide and the part the user is most
likely to want different, so it is **proposed**, the same way step 1 asks about
the constellation: put the eleven steps in the message, then ask whether to take
them as they are or change them. Nothing goes into the file before that answer.

It works against the Workbook's board. The status names come from `workbook.yml`
`board`; the steps below use the default (Backlog, Ready, In Progress, In Review,
Done), and a project with its own states writes its own names into them.

**Where the settled flow lands depends on the Workbook, not on the code.** Count
what the steps touch: the branch name comes from the story id, the story file,
its status and its criteria are all Workbook. In a public repository with an
internal Workbook that is either useless or revealing, so the whole flow goes into
the private file.

And **do not generalise it to make it publishable**. "Set the story to In
Progress" in a repository with no visible Workbook is an instruction into the
void, and it still describes how your agent works against your board. The choice
is where it goes, not how vague it is. In the private file it may be fully
concrete: the real status names, the real paths, the actual `git` commands.

The draft pull request is the one step that looks public and is not: in this flow
it is the place your review happens, not a contribution path.

**The flow moves stories, it does not write them.** Moving the `status` and
ticking a criterion done are its own business, each a one-field commit on the
`workbook` branch (`references/workbook-rules.md`, "Work items are written by one
skill only"). Creating a story, enabler or task, or changing what it says - its
text, its criteria, its parent - is not, however obvious the need looks in the
middle of a task: that goes through `planning-stories-tasks-workbook`, or the
backlog stops being consistent one story at a time.

**This sentence has to be in the file, and it has to address every agent, not
just the one reading the flow.** The planner that wants to split a story, the
implementer that trips over work nobody planned, the reviewer that finds a
defect: none of them knows that `planning-stories-tasks-workbook` exists. The role
prompts cannot carry it either - they ship with the CLI to every workbench,
including the many that have no Workbook and no discovery - so the project's own
instructions are the only channel. Write it as a rule for anyone working this
repository: **name new work to the user, do not file it.**

It goes in the same file as the flow: public where the Workbook is public,
private where it is not.

1. Take the story the user names, or propose the next one in **Ready** by id and
   title, in roadmap order: the first journey or enabler in
   `.workbook/roadmap.yml` (`now`, then `next`, then `later`, then the ones it
   does not list) that has a story or task in Ready, and within it the lowest
   id. Building follows the roadmap;
   the flow never changes it. Read it in `.workbook/stories/`, then what it points at: its parent
   journey, its personas, its subject area in `domain-model.yml`, its screen in
   `design.md` when `design` is set, and its acceptance criteria. The screen
   itself is read from the design tool: the link is `prototype` in `design.md`,
   the artboards or frames are the screen's `frames`, read through the tool for
   that source (the Artifact tool for Claude Design, the workbench's `figma` MCP
   server for Figma). A screen that cannot be read stops the work; it is never
   built from the description. A task runs the
   same way, with its parent enabler and the technical-brief decisions that
   enabler names.
2. Create a branch from the story: the story id plus a slug from its title.
3. Open a draft pull request, where the code host supports one.
4. Move the story to **In Progress**: set its `status` and commit that one field
   at once (`S-012: status Ready -> In Progress`, trailer
   `{"artifact":"story","id":"S-012","op":"edit","target":"status"}`).
5. Implement.
6. When the implementation stands, tell the user what to test and check,
   criterion by criterion.
7. Once they confirm, commit the code, and tick each criterion the confirmation
   covers: `{#crit-add}` becomes `{#crit-add done}`, one commit per criterion
   (trailer `{"artifact":"story","id":"S-012","op":"edit","target":"criterion#crit-add"}`).
8. Push the code branch, which updates the pull request. Never push the
   `workbook` branch: the viewer's sync does that.
9. Move the story to **In Review** and take the pull request out of draft
   (`gh pr ready <n>`). The two belong together: a board that says "in review"
   next to a draft that says "not yet" is the one contradiction this flow is
   built to avoid, and it leaves the maintainer guessing which one is true.
10. Ask **once**, and list what the yes covers: the merge, deleting the pull
    request branch, switching to main locally and pulling there, and moving the
    story on. Write the actual commands into the question. One yes authorises the
    whole sequence, and the steps then run without asking again.
11. Move the story to **Done**.

The story's page in the viewer is `/stories/S-012`; where the flow points at a
story, it uses the id and that route.

Two properties are worth naming in the file rather than leaving implicit,
because they are what makes the flow safe: the agent never merges and never
closes without the user's word (steps 6 and 10), and every state change on the
board is paired with something that actually happened in the repository. A board
whose states move on their own is a board nobody trusts.

**Two gates, not one per step.** The flow asks the user twice, at step 6 and at
step 10, and each question covers everything that follows it until the next
gate. Write that into the file: without it, an agent facing four outward actions
in one step will reasonably ask before each one, and asking again after a yes is
not caution, it is the yes not being worth anything.

**Who does the outward steps.** The roles have a guard that denies the
implementer anything leaving the machine - it commits, it never pushes. So the
push, the merge and the cleanup belong to the session that coordinates the
roles, not to a role. Say so in the file, or the coordinator looks for a role to
hand it to and finds none.

If the session still asks per command after the yes, that is not the flow but the
session's permission mode. The fix is an allowlist in the project's
`.claude/settings.json`, and it is the user's call, not something this skill
writes for them: `gh pr merge` and `git push` are exactly the operations someone
may want to keep confirming. Name it as an option, with what it would allow.

Where the user wants it different, take their version. This is a proposal, not a
policy.

## Step 4: Confirm, before anything is written

Summarize what is about to be written: which files at which paths, the
constellation that decides the split, the sections and which Workbook file each
one came from, and the flow as it now stands. Show the README in full - it is
short and it is the file strangers read. Then ask once whether it fits and
integrate the corrections.

Unlike the Workbook skills, this one asks before it writes: its files are not in
the Workbook, the viewer does not show them, and nobody can comment on a line of
them there. This step exists because the previous three each produce content and
none of them is a decision the user saw in full. Without the gate, a skill that says
"propose" in prose gets read as "write" by anyone following the numbered
structure - and the flow, which was meant to be a proposal, lands in the file
unasked.

## Step 5: Write the files, and report

Read the templates from `references/templates.md`. Write the README and the
public agent instructions to `projects/<project>/`, the private instructions to
`projects/<project>/.claude/` or `.opencode/`, and add the private path to
`projects/<project>/.gitignore`. Do not commit them: say which files are new or
changed and that committing them is the user's call.

Then report in the user's language: which files, which constellation, and one
line per section on where its content came from (`technical-brief.md`, the
convention `conv-sync`, ...), so a wrong line can be traced back to the Workbook
file that produced it rather than argued about. Name the next step: the build,
starting with the first story in Ready, through the flow now in the file.

## Style

- Derived, never invented. When something is missing, name the gap instead of
  filling it.
- **Nothing is written before step 4.** Assembling content is not the same as
  agreeing it.
- Short. This file is read before every task.
- No em dash (`references/workbook-rules.md`).

# Templates: the files a new repository starts with

Markdown files in the project, not Workbook files: they go into
`projects/<project>/` on the project's own branch, never into `.workbook/`.
Remove the `{...}` hints.

- `README.md` in the project root, for people.
- The agent instructions in the project root: `CLAUDE.md` for Claude Code,
  `AGENTS.md` for OpenCode and Copilot, same content.
- The **private** instructions in `.claude/CLAUDE.md` (or
  `.opencode/AGENTS.md`), added to the project's `.gitignore`, only in the
  constellation that needs them (public code, internal Workbook).

None of them is committed by the skill: committing on the project's branch is
the user's call.

## Output language

**English**, unless the user asks otherwise. This is the exception among the
artifacts: it lives in the project, beside the code, the ADRs and the commit
messages, and the next agent to work the repository reads it. Entity and
attribute names come from `domain-model.yml` as they are, and the technical
markers (paths, commands, tool names, `docs/adr/`, `monoceros-ctl`, story ids,
the board's status names) stay verbatim.

Where the user does want their language, the entity names still do not follow -
they are what the build compiles against.

---

## README.md

```markdown
# {Product}

{The brief's pitch, one sentence.}

## What this is for

{Two or three sentences from the brief's problem and audience: the problem and
who has it. The part a stranger reads.}

## Status

{Early, and what does not exist yet. Honest, not modest.}

## Getting it running

{Requirements, then the commands. From the technical brief's `monoceros`
mapping: `monoceros init {name}` with one flag per field it sets (`--template`,
`--with-languages`, `--with-services`, `--with-features`, `--with-mcp-servers`,
`--with-apt-packages`, `--with-repos`, `--with-ports`), then
`monoceros apply {name}`. Or the plain steps where the project is not a
workbench.}

## Configuration

{The environment variables the technical brief names, with what each one is for.
Names only. No values, and no default that would work in production.}

## License

{Only where it is decided. Where it is not, this section is absent and the gap is
reported to the user instead - a licence is not something to pick on their
behalf.}
```

Rules for the README:

- **The most public file in the repository.** No story id, no `.workbook/` path,
  no viewer link, no customer name, not in a "see also" either.
- **Short.** A new project earns nothing by a long README, and every line has to
  come from a Workbook file.
- **It stops being yours** the moment the project has one. From then on propose,
  never rewrite.
- **Contributions from outside** are not covered by the discovery. Where the code
  is public, say the file is silent on it until it is decided. Where it is
  private, the question does not arise.

---

## The public agent instructions

```markdown
# {Product}

{Two sentences from the brief: what this is and for whom.}

## Stack

- {language, from the technical brief's `monoceros` mapping}
- {service} - {what it holds}
- Brought by the app itself, not by the workbench: {frameworks and libraries,
  from the technical brief's decisions}

## Conventions

{Verbatim from the technical brief's `:::convention` blocks, one line each.}

- **{Authentication}**: {…}
- **{Validation}**: {…}
- **{Error shape}**: {…}
- **{Identifiers}**: {…}
- **{Migrations}**: {…}

## Domain vocabulary

{The entity names from `domain-model.yml`, one line each from their `sentence`.
Names in the naming language the model settled on; the sentence in the output
language.}

- `{Entity}` - {one line}
- `{Entity}` - {one line}

## Structure

{Only with more than one subject area in the domain model; otherwise drop the
heading.}

- `{module}` - {area}: owns `{Entity}`, `{Entity}`
- `{module}` - {area}: owns `{Entity}`; reads `{Entity}` from `{module}`

Direction: `{module}` → `{module}`, never back. An area changes only its own
entities and reads the others' through what the owning module offers. The
boundary check ({the check from the technical brief}) runs in the acceptance
command; do not switch it off to get a story green.

## Decisions

Under `docs/adr/`, numbered. A decision recorded there is settled: build on it,
and if it has to be overturned, say so and name the ADR by number.

## Running the work

- Servers are declared in `.monoceros/launch.json` and driven with
  `monoceros-ctl start|stop|logs`. Never a bare shell start, never `pkill`.
- An acceptance command has to be able to fail: {the shape this project uses}.
  {With more than one subject area: it runs the boundary check too.}

## Development flow

{The eleven steps, or the user's version of them - **only if the Workbook is
public**. Here they name the Workbook: `.workbook/` in this project, a worktree
of the branch `workbook`, the board's statuses from `.workbook/workbook.yml`,
the story files in `.workbook/stories/`, the build order from
`.workbook/roadmap.yml`, the one-field commits with
`git -C .workbook` and their `Workbook-Change:` trailers, and that the
`workbook` branch is never pushed by hand. Where the Workbook is internal, this
heading is absent from the public file and the flow lives in the private one.}

{Addressed to every agent working this repository, not only to the one reading
the flow, and in the same file as the flow: this flow moves stories along the
board and ticks their criteria, it never creates a story, enabler or task and
never rewrites what one says. Work that turns up during a task is named to the
user and planned through `planning-stories-tasks-workbook`, so the backlog keeps
its shape. Without this paragraph no agent knows that skill exists.}

## Out of scope

{The brief's `:::exclusion` blocks, one line each. What is deliberately
postponed (a `:::frame` in the brief) says so and names what keeps it open.}
```

## The private file

Only in the constellation with public code and an internal Workbook. Nothing in
here is referenced from any committed file.

```markdown
# {Product}: internal references

Machine-local, gitignored. Nothing that is committed points at anything in
here.

## Workbook

`.workbook/` in this project, a worktree of the orphan branch `workbook`, shown
by its viewer at the address the workbench briefing lists for this project. The
viewer and you share the files: commit every edit there at once with
`git -C .workbook`, and never push that branch, the viewer's sync does.

- Brief: `.workbook/brief.md`
- Personas: `.workbook/personas/`
- Journeys: `.workbook/journeys/`
- Domain model: `.workbook/domain-model.yml`
- Technical brief: `.workbook/technical-brief.md`
- Design: `.workbook/design.md`
- Stories: `.workbook/stories/` (viewer: `/stories/S-NNN`)
- Enablers and their tasks: `.workbook/enablers/`, `.workbook/tasks/`
- Roadmap, the build order of journeys and enablers: `.workbook/roadmap.yml`
  (viewer: `/roadmap`)

## Board

- {The statuses from `.workbook/workbook.yml` `board`, in order}

## Development flow

{The eleven steps live here and nowhere else, and here they are concrete: the
real status names, the real paths, the actual `git` commands and the
`Workbook-Change:` trailers. Absent from this file when the Workbook is public,
because then the flow is in the public one. The paragraph on who writes work
items goes with it.}
```

Rules:

- **The split is decided by one rule**: what describes the code is public, what
  names the instance, the customer or an internal artifact is not.
- **The development flow follows the Workbook, not the code.** Story ids, the
  board's statuses, the story files and their criteria are all internal
  artifacts, so with an internal Workbook the whole flow is private.
  Generalising it is not a compromise: an instruction about stories in a
  repository without a visible Workbook helps nobody and still describes how the
  agent works against that board.
- **No public file points at a private one.** Not the README, not the docs, not
  a code comment, not a commit message. The public file may say that internal
  coordinates exist; it does not say where.
- **Credentials never appear in either file**, not even in the private one. It
  names the variable, never the value.
- **Every line traces to a Workbook file.** A convention that is in neither the
  technical brief nor the dialog does not go in, however sensible it looks.
- **Short.** This file is read before every task in the repository.

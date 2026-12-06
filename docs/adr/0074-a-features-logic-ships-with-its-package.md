# ADR 0074: A feature's logic ships with its package, the CLI only runs hooks

- Status: accepted
- Date: 2026-12-05
- Implements: #166
- Relates to: [ADR 0054](0054-apply-delivers-current-tools-upgrade-moves-the-services.md)
  (`refresh.d`), [ADR 0069](0069-feature-processes-run-outside-projects.md)
  (managed processes), [ADR 0070](0070-a-feature-declares-what-it-requires.md)
  (`requires`), [ADR 0071](0071-features-report-into-status-and-check.md)
  (`status.d`, `check.d`), [ADR 0073](0073-a-features-skills-ship-with-the-features-package.md)
  (skills in the feature's package)

## Context

The CLI knows the `workbook` feature by name. It finds every `.workbook/`,
writes one managed launch config per Workbook with its environment, checks out
the `workbook` branch after a clone, lists the Workbook apps in `AGENTS.md`, carries
the Workbook rules in `conventions.md`, reserves the `workbook-*` route names,
brings the docs MCP server along and removes the Workbook skills when the
feature leaves. Every change to any of that waits for a CLI release, although
the Workbook has its own repository, package and pipeline.

## Decision

**The feature stays a catalog feature of this repository.**
`components/features/workbook/` keeps its `component.yml` and `install.sh`, and
`release-features.yml` publishes it as before. It is ours, so it belongs in
the catalog; what changes is how little it holds.

**Everything the Workbook does in a workbench lives in its package.** The
feature's `install.sh` installs `@getmonoceros/workbook` and writes one-line
hook scripts that call the package. The refresh hook brings the package up to
date on every `apply` (ADR 0054), so a change to the logic reaches a workbench
with a Workbook release alone. `install.sh` and `component.yml` change only
when a hook is added or the descriptor changes.

**The CLI offers generic hooks and knows no feature by name.** A feature's
`install.sh` writes scripts into `/usr/local/share/monoceros/<hook>.d/`, the
CLI runs what is there, best-effort: a failing script never fails the command.
Next to `refresh.d`, `post-create.d`, `notes.d`, `status.d` and `check.d`:

- `apps.d/<feature>.sh` prints one JSON object per process the feature wants
  running: `name`, `command`, `cwd`, `env`, `description`. The name starts
  with `<feature>-`. The CLI runs the scripts in the container as the
  workspace user, at `apply` and from the route sync whenever the top-level
  entries of a project directory changed. It assigns each new process a port
  and writes, starts, stops and removes the managed launch configs (ADR 0069).
  A script that fails leaves its feature's processes as they are.
- `post-clone.d/<feature>.sh <repo-dir>` runs after every clone, in
  `post-create.sh` and in `add-repo`.
- `briefing.d/<feature>.sh` prints markdown that `apply` puts into
  `.monoceros/conventions.md` under the feature's name, once the container
  runs. What a feature tells the agent is as much its logic as the rest, so it
  changes with the package, not with the CLI.

**The CLI keeps assigning the ports.** One writer for the managed range
`47000`-`47099`, as ADR 0069 has it. A feature never picks a port; it reads
`PORT` from its environment, so two features with processes cannot collide.

**What the CLI still does, it does for every feature alike.**

- `AGENTS.md` lists every managed process with its description and address.
- A project route clashes with any managed process of the same name.
- `apply` removes every skill and OpenCode command whose notice names a
  feature that is no longer in the yml.
- `requires.mcpServers` in a feature's descriptor names catalog MCP servers its
  skills read; `init` and `add-feature` add them along, `apply` hints when one
  is missing. This replaces the CLI's list of features that need the docs
  server.

**For the Workbook** the package answers `apps.d` (one Workbook app per
`.workbook/`, with `WORKBOOK_DIR` and `WORKBOOK_ME` from the repository's git
identity), `post-clone.d` (check out the `workbook` branch), `briefing.d` (the
Workbook rules), `status.d` and `check.d`. Its tests move to its repository.

**Features from a team's own templates are a separate step.** A feature folder
with `component.yml` and `install.sh` under `templates/features/` can be built
the way dev and e2e build features from source today; that is its own issue.

## Consequences

- A change to how the Workbook runs in a workbench, its rules for the agent
  included, ships with a Workbook release.
- The hook directories are a contract between two release cycles. They stay
  few and small; a new one needs a CLI release before a feature relies on it.
- A change to the feature's `component.yml` or `install.sh` still needs a
  workbench release, as for every catalog feature.

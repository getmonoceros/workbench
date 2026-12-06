# ADR 0071: Features report into `status` and `check` through `status.d` and `check.d`

- Status: accepted
- Date: 2026-11-28
- Amended by: [ADR 0074](0074-a-features-logic-ships-with-its-package.md):
  the Workbook's `status.d` and `check.d` logic ships with its package
- Implements: #157
- Relates to: [ADR 0054](0054-apply-delivers-current-tools-upgrade-moves-the-services.md)
  (the `refresh.d` hooks this mirrors),
  [ADR 0069](0069-feature-processes-run-outside-projects.md) (the managed
  processes `status` and `check` list generically)

## Context

The `workbook` feature has state worth seeing in `monoceros status` (is each
Workbook in sync, how many changes wait) and problems worth reporting in
`monoceros check` (a `workbook` branch that is not checked out, a file the
Workbook app cannot read). Teaching both commands about Workbooks would put one
feature's knowledge into the core, and the next feature would need the same.

## Decision

**A feature drops scripts into the image, the commands run them.** Next to
`refresh.d/` and `post-create.d/`, a feature's `install.sh` may write:

- `/usr/local/share/monoceros/status.d/<feature>.sh`, which prints one
  `<label><TAB><detail>` line per entry. `status` runs every script in the
  running container as the workspace user and prints a section per script,
  headed by the script's name.
- `/usr/local/share/monoceros/check.d/<feature>.sh`, which prints one
  `<where><TAB><what><TAB><fix>` line per finding. `check` runs them the same
  way and reports each under "Features", like its own findings.

Scripts are best-effort: a failing one prints nothing and the command goes on.
With the container down, neither runs. `check` asks the container only when
the yml has a feature or a managed process exists.

**What stays generic in the core:** the managed processes (name, address, run
state) in `status`, and a managed process that should run but does not in
`check`.

**For the Workbook**, `status.d` asks each Workbook app for its sync state
(`GET /api/sync`), and `check.d` reports `origin/workbook` not checked out
(#158) and the files the Workbook app leaves out (`GET /api/broken`).

## Consequences

- `status` and `check` stay free of feature knowledge; a feature brings its
  own report and ships it with its own release.
- A feature entered without the catalog reports too, because the scripts live
  in the image.

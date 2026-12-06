# ADR 0073: A feature's skills ship with the feature's package

- Status: accepted
- Date: 2026-12-03
- Relates to: [ADR 0068](0068-the-discovery-is-a-workbench-feature.md) (skills
  written into every coding agent's directory; this moves where the Workbook's
  come from), [ADR 0054](0054-apply-delivers-current-tools-upgrade-moves-the-services.md) (the refresh hook that
  now writes them), [ADR 0067](0067-one-role-feature-for-every-coding-agent.md)
  (the per-agent layout)

## Context

The `workbook` feature has two halves that share one contract, the storage
schema: the Workbook app, which reads a `.workbook/` tree, and the seven
discovery skills, which write it. The Workbook app lived in its own repository
and package, `@getmonoceros/workbook`. The skills lived in the workbench, under
`packages/cli/templates/workbook/`, and the CLI copied them into the agents'
skills directories at apply, the way it does for `discovery-atlassian`.

That split one feature across two repositories. A schema change meant a commit
in the Workbook repository and a matching one in the workbench, released on two schedules,
and nothing in either repository said where the other half was. A templates
directory of the CLI is also the wrong home for the text of a feature that has
a package of its own: the workbench cannot stay extensible if every feature's
content lands in the CLI.

## Decision

**A feature that ships a package of its own ships its skills in that package.**
For the Workbook that is `skills/` and `skills-shared/` in the
`monoceros-workbook` repository, published with the Workbook.

**The package writes its skills itself, in the container.** The CLI runs on the
host and never sees the package, which is installed into the image. So the
package carries `bin/install-skills.mjs`, and the feature's refresh hook runs
it on every apply, right after it has brought the Workbook up to date. It writes
each skill, with the shared files copied in, for every coding agent on PATH, in
the layout of ADR 0068 (OpenCode gets its one-line command per skill), and
takes out what it wrote for an agent that is gone or a skill the package no
longer ships. What it wrote carries the same notice as before, which is how it
recognises its own files.

**The CLI keeps no copy.** It only takes the skills out when the feature leaves
a workbench, since the skills directories are persistent bind mounts and the
package can no longer run. It recognises them by the notice, so it needs no
list of names that could drift from the package's. The hint about the
`monoceros-docs` MCP server stays in the CLI, because it is about the yml.

## Consequences

- A skill change and the Workbook app change it follows are one commit in one
  repository, tested there (`pnpm test`), and reach a workbench with the next
  Workbook release, without a CLI release.
- The skills update with the Workbook on every apply, through the same refresh
  that keeps the Workbook current; a local tarball build (dev) brings its own
  skills.
- `discovery-atlassian` stays as ADR 0068 describes: it has no package of its
  own, so its skills stay with the CLI.
- A feature that later gets skills of its own and has a package follows this
  ADR, not ADR 0068's templates directory.

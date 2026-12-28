# ADR 0079: A new major reaches new workbenches only

- Status: accepted
- Date: 2026-12-28
- Implements: [#176](https://github.com/getmonoceros/workbench/issues/176)
- Amends: [ADR 0054](0054-apply-delivers-current-tools-upgrade-moves-the-services.md)
  (`apply` delivers current tools),
  [ADR 0067](0067-one-role-feature-for-every-coding-agent.md) (the guard in
  OpenCode)

## Context

`apply` keeps the tools of a feature current (ADR 0054). For OpenCode that stops
at the major: the feature installs `opencode-ai@1`, and OpenCode itself moves to
a new major only when asked.

OpenCode 2 is a second npm package, `@opencode/cli`. It has a different plugin
API, runs no language servers, and lets an agent leave the project without
asking. New workbenches should get it. A workbench somebody works in should not
change under them, neither on `apply` nor on `upgrade`.

One default cannot say both. The option's `default` is what a yml without the
option means, and every yml written before OpenCode 2 has no `version`. Raising
it would move all of them.

## Decision

**An option can have an `initial` value next to its `default`.** `default` stays
what a missing option means. `initial` is what `init`, `add-feature` and a
template that names the feature write into a new entry. For OpenCode's `version`
that is `'1'` and `'2'`.

**The value stands in the yml.** The option is `surface: yml`, so a new
workbench says `version: '2'` and an old one can be moved by adding the line.
The yml stays the place that answers which major a workbench runs.

**A missing option is not a difference `add-feature` may fill.** Repeating
`add-feature <name> opencode` on an old entry still changes nothing. `sync`
compares the entry as if the `default` were written out, so a template that
brings `version: '2'` is a conflict the builder decides, not an addition.

**The major decides everything that differs.** `install.sh` picks the package,
and the CLI writes the config, the theme file and the guard plugin for it. Both
read the first number of the version, and `latest` stays with 1.x, where it
always pointed.

**The protection does not get weaker with the move.** OpenCode 2 gets a rule
that asks before the agent leaves the workspace, and the closed paths (`home/`,
`data/`, `.devcontainer/`, the git credentials) are denied to its shell as well,
because it no longer checks the paths of a command.

## Consequences

- The `default` of such an option never changes again. The next major raises
  `initial`.
- The shell rules match the text of a command. They stop the direct way to a
  closed path, not a command that hides it, and a command that only mentions
  such a path is refused too.
- The CLI and the `opencode` feature have to be released together: an older CLI
  with the new feature stays on 1.x, a newer CLI with the old feature would ask
  `opencode-ai` for a 2.x that does not exist.

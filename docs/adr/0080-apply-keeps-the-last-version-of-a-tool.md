# ADR 0080: `apply` keeps the last version of a tool

- Status: accepted
- Date: 2026-12-31
- Amends: [ADR 0054](0054-apply-delivers-current-tools-upgrade-moves-the-services.md)
  (decision 3, what is left after a failed update)

## Context

A tool is installed into a cached image layer, and every `apply` recreates the
container from it. A refresh hook then updates the tool (ADR 0054). What it
installs lies in the container and is gone with the next `apply`, which starts
at the image's version again.

As long as every update succeeds, nobody notices. When one fails, "keeping the
version from the image" means the version from the day the layer was built. A
workbench that had run Workbook 0.21.7 came back with 0.21.5, because npm could
not fetch a dependency published ninety seconds before. The skills went back
with it.

For `acli` and `twg` no failure was needed. Their hooks ask once a day and
remember that in the workspace. The second `apply` of a day found the stamp,
skipped the update, and left the version from the image.

## Decision

**`apply` keeps a copy of what a refresh hook installed, and puts it back
before the next hook runs.** The copy lies in the workspace under
`.monoceros/kept-tools/`, which outlives the container. The hook then compares
the kept version with the published one, so a failed update, a missing network
or a hook that does not ask today all leave the last version.

- **The image is never shadowed.** A copy is put back only when it is newer
  than the image's version, and it is deleted once the image is as new. So
  `upgrade` keeps moving the tools, which is why ADR 0054 rejected a volume for
  the install.
- **One copy per tool**, and none while the image is current.
- **A damaged copy never replaces a working tool.** It is unpacked beside the
  tool, and its version is read before anything is swapped.
- **A copy fits one processor and one place.** Both are part of its file name.
  A restored backup can be on another machine, and another major can be another
  package (ADR 0079).
- **A pinned version still suppresses all of it.** It has no refresh hook, and
  the copies hang on the hook.

The descriptor names the commands a hook keeps current
(`refreshes: { claude-code: [claude] }`). What belongs to a tool is read off
its command: a link into an npm package or a uv tool means that directory and
the links into it, anything else is the file itself.

The hooks also say why an update failed, with the line the package manager
printed.

## Consequences

- The copies cost disk space in every workbench. Measured, packed: Claude Code
  178 MB, OpenCode 1 85 MB, OpenCode 2 273 MB, graphify 289 MB, `twg` 60 MB,
  `gh` 14 MB. Packing takes about one second per 30 to 40 MB and happens only
  when a version changed.
- An `apply` that used to download the same update again unpacks the copy
  instead. With OpenCode 2, the Workbook and `gh` behind the published versions,
  the refresh took 35 seconds the first time and 8 the next.
- `remove` leaves the copies out of its backup.
- What a tool updates on its own while the container runs is not in the copy.
  After a failed update the builder gets the version the last `apply` left.
- The mechanism is in the generated `post-create.sh` and the descriptors, both
  part of the CLI. It works for existing workbenches with their next `apply`.
  The reason in the message is in the features and needs their next version.
- Copilot is left out: it updates itself into a directory that persists.

## Rejected

- **Remembering only the version number and installing it again.** Costs no
  space, but needs the registry that has just failed, and `acli`, `twg` and
  `gh` offer no way back to a version.
- **A copy for the whole machine.** Would save space with several workbenches,
  but a workbench would then depend on what another one did.

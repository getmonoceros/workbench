# ADR 0077: The catalog knows which Node each runtime ships

- Status: accepted
- Date: 2026-12-26
- Implements: [#183](https://github.com/getmonoceros/workbench/issues/183)
- Relates to: [ADR 0017](0017-per-container-image-pinning.md) (the pinned runtime),
  [ADR 0070](0070-a-feature-declares-what-it-requires.md) (`requires` checks the
  language version)

## Context

Node is built into the runtime image, so `node` in a workbench yml installs
nothing, and neither did `node:22`, because the descriptor said
`defaultVersion: 22`. That was right as long as every runtime shipped Node 22.

From runtime 1.13.0 on, the image ships Node 26 (22 reaches end of life on
2027-04-30). The descriptor travels with the CLI, the image is pinned per
workbench. One value cannot describe both. With `defaultVersion: 26` alone, a
workbench on runtime 1.12.0 would go wrong twice:

- `node:26` counts as built in, installs nothing, and the workbench runs on 22.
- `node:22`, which `init` wrote into nearly every existing yml, counts as a
  deviation and installs a second Node 22 next to the one in the image.

## Decision

**The descriptor of a built-in language maps runtime versions to the version
they ship**, each entry valid from that runtime on:

```yaml
language:
  builtin: true
  defaultVersion: 26
  builtinVersions:
    1.0.0: 22
    1.13.0: 26
```

`builtinLanguageVersion(name, runtimeVersion)` reads it. Everything that has to
know what is built in asks it with the workbench's own pin: which languages
install as a feature, what `requires` compares against, and which version
`add-language <name> node` writes.

| yml       | runtime 1.12.0 (Node 22) | runtime 1.13.0 (Node 26) |
| --------- | ------------------------ | ------------------------ |
| `node`    | nothing to install, 22   | nothing to install, 26   |
| `node:22` | nothing to install, 22   | installs 22              |
| `node:26` | installs 26              | nothing to install, 26   |

- `defaultVersion` stays the version `init` writes, and equals the newest entry.
- While `MONOCEROS_BASE_IMAGE_OVERRIDE` replaces the pinned image, the pin says
  nothing about the image that runs, and the newest entry counts.
- Entries are never removed. An old image stays pinned until its builder
  upgrades.

**`upgrade` leaves a pinned `node:22` alone and says what it means now.** After
the move to 1.13.0, that workbench gets Node 22 installed as a feature on top of
the image. `init` wrote the pin, so the builder may not know about it, but the
yml is the source of truth, and changing a major version under a project is not
the CLI's call. `upgrade` names the command that does it instead.

**`yarn` in the image goes through corepack.** The Node 26 base has neither, so
the Dockerfile installs corepack from npm and switches it on for `yarn` only. A
project gets the version its `packageManager` field names, and one without the
field gets the Yarn 1.22.22 baked into the image. This is the counterpart of
`mvnw` and `gradlew`: the project decides, the yml does not repeat it. The
upstream Node feature keeps a `yarn` it finds, so `node:22` in the yml gets the
same behaviour. pnpm is left alone, because it follows the field on its own.

Up to runtime 1.13.0, corepack was there but switched off. `yarn install` in a
project on Yarn 4 failed until somebody ran `corepack enable` with sudo, and
again after every `apply`.

## Consequences

- A new Node major in the image takes two edits: the `FROM` line and a
  `builtinVersions` entry with the runtime version it will be released as. A
  test fails when they disagree, and when the image is released under a version
  below that entry.
- An older CLI does not know the table. It treats `node:22` as built in on every
  runtime, so with a hand-pinned runtime 1.13.0 it would run on Node 26. `init`
  of that CLI pins its own older runtime; only an `upgrade` with an outdated CLI
  gets there, and the update notice covers that.

## Rejected

- **Ask the image** (a label, or `docker run … node --version`): `apply` decides
  on the features before the image is pulled, and the published images carry no
  such label.
- **Rewrite `node:22` to `node:26` in `upgrade`**: a silent major jump for the
  project's own code.
- **Go to 24 instead of 26**: 24 is already in maintenance and ends a year
  earlier. Nothing in the image or the features spoke against 26.
- **A yml option for Yarn, like Java's `installMaven`**: Yarn is there already,
  what differs is the version, and that belongs to the project. One value per
  workbench could not serve two projects.
- **Move to Debian trixie in the same step**: a second change with its own
  effects (Python 3.13 instead of the 3.11 graphify installs with). Bookworm
  gets the same Node.

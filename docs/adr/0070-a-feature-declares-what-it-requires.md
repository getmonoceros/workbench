# ADR 0070: A feature declares what it requires, and `apply` checks it

- Status: accepted
- Date: 2026-11-28
- Implements: #157
- Relates to: [ADR 0017](0017-per-container-image-pinning.md) (the pinned runtime),
  [ADR 0069](0069-feature-processes-run-outside-projects.md) (the runtime
  support the `workbook` feature needs)

## Context

A feature can depend on the workbench around it. The `workbook` feature needs
a runtime whose `monoceros-ctl` knows managed processes, and a Node that fits
the Workbook's `engines` range. Without a check it installs and then fails
inside the container: the Workbook app does not start, or the build breaks on a
Node that a later `add-language` pinned too old, and the cause is far from
where it shows.

The catalog had one precedent, a language's `cacheMinRuntime`, which
silently skips the cache volumes on an older runtime. A feature that does not
fit cannot be skipped silently: the builder asked for it.

## Decision

**A feature's descriptor carries a general `requires` block**, read by
`apply` for every feature in the yml before anything is built:

```yaml
feature:
  requires:
    runtime: 1.12.0
    languages:
      node: '>=22.22'
```

- `runtime` is compared with the pinned `runtimeVersion`. While
  `MONOCEROS_BASE_IMAGE_OVERRIDE` replaces the pinned image, the pin says
  nothing about the image that runs, so the runtime is not checked.
- `languages` maps a language to a range of space-separated comparators. It is
  compared with the yml's entry for that language, or, without one, with the
  runtime's own version for a built-in language. A version given only up to
  the major (`node:24`) stands for the newest release in it, because that is
  what the language feature installs. A tag like `lts` is not checked here.

**On a mismatch `apply` aborts** with one line per unmet requirement that names
the feature, the condition and the fix (`monoceros upgrade <name>`, or
`monoceros add-language <name> <lang>:<version>`).

**No minimum CLI field.** The descriptor ships with the CLI, so a CLI that
knows a feature can do what it asks, and an older CLI does not know the
feature at all.

**The feature's own install script checks the real version as a safety net**,
for a feature entered by OCI ref past the catalog, where `apply` has no
descriptor to read.

## Consequences

- A feature and the runtime are released apart; the feature states which
  runtime it needs instead of waiting for one.
- `requires` is catalog-side only. It is not written into the published
  `devcontainer-feature.json`.

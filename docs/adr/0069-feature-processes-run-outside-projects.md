# ADR 0069: A feature's long-running processes run outside `projects/`

- Status: accepted
- Date: 2026-11-28
- Amended by: [ADR 0074](0074-a-features-logic-ships-with-its-package.md):
  which processes a feature wants comes from its `apps.d` script, not from
  code in `apply`
- Implements: #157
- Relates to: [ADR 0028](0028-restore-running-apps-across-apply.md) (the
  `reconcile` primitive and the pid file as the "wanted" marker),
  [ADR 0059](0059-apps-come-back-after-a-container-restart.md) (apps come back
  after a restart), [ADR 0007](0007-port-management-traefik.md) (the proxy and its
  dynamic config)

## Context

The `workbook` feature runs one Workbook app per Workbook, a server that has to be
up whenever the workbench is. `monoceros-ctl` already keeps servers up: it
starts, stops, lists and reconciles the apps it finds at
`projects/**/.monoceros/launch.json`, and brings them back after an `apply`
or a container restart.

The proof of concept (#161) ran the Workbook app exactly that way, as an app in
`projects/workbook-viewer/`. That does not carry over to a feature. A folder
appears in the builder's project space, anyone can change the Workbook there,
and `projects/` is the bind mount, so it shows up prominently on the host.

## Decision

**`monoceros-ctl` has a second source: `.monoceros/apps/<app>/launch.json` at
the workspace root.** Same launch-config format as an app's. `start`, `stop`,
`logs`, `list` and `reconcile` treat both alike, pid files and logs included
(`.monoceros/run/<app>/`, `logs/<app>/`). A name under `projects/` wins over a
managed one. A managed target's `cwd` may be absolute, because what it runs
lives in the image, not in the workspace. `list --json` marks each target with
`managed`.

**Only `apply` writes these configs, for a feature.** For the `workbook`
feature that is one app `workbook-<project>` per `.workbook/` found, whose
command is the Workbook installed in the image (root-owned under
`/usr/local/lib/node_modules`). `apply` removes the config of a Workbook that
is gone, and every one when the feature is removed; the Workbooks themselves
stay untouched.

**Ports come from a range of their own, `47000`-`47099`.** Whoever writes the
config assigns the lowest free one, skipping `routing.ports`, every port in a
project's launch config and every port another managed process holds. Once
assigned it stays in the config, so the address survives restarts and later
applies. The workspace container reserves the range
(`net.ipv4.ip_local_reserved_ports`), because Linux would otherwise hand its
ports to outgoing connections (#182).

**Each managed process gets an exact route, `<name>-<app>.localhost`.** The
proxy's dynamic config reads the managed configs itself, so a command that
only changes ports (`add-port`, `remove-port`) cannot drop these routes, and
the file stays while a managed process is left. The workspace joins the proxy
network for them when the yml declares no port.

**`status` lists them generically** in a section of their own, with address
and run state, and `check` reports one that has a config but does not run.
Neither knows what the process is.

## Consequences

- A feature's server is out of the builder's sight and reach, and still comes
  back after a restart with the machinery the apps already use.
- The runtime ships this from 1.12.0 on; the `workbook` feature requires it
  ([ADR 0070](0070-a-feature-declares-what-it-requires.md)).
- A Workbook created after `apply` gets its Workbook app from the host-side daemon of
  #155, which writes the same config and starts it. Until then, the next
  `apply` does.

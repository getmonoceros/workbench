import { promises as fs } from 'node:fs';
import path from 'node:path';
import { containerDir } from './paths.js';
import { LAUNCH_FILENAME, type LaunchConfig } from './launch-config.js';

/**
 * Processes Monoceros itself runs for a feature, outside the builder's
 * `projects/` (ADR 0069): `.monoceros/apps/<app>/launch.json` at the workspace
 * root. Same launch-config format as an app's, written by `apply` and never by
 * the builder or the agent. `monoceros-ctl` starts, stops, lists and
 * reconciles them like the apps; the proxy routes each as `<name>-<app>.localhost`.
 */
export const MANAGED_APPS_DIR = path.join('.monoceros', 'apps');

/**
 * The ports a managed process may get. Kept apart from what a builder's own
 * servers usually take, and assigned lowest-free-first by whoever writes the
 * launch config, skipping every port the workbench already uses.
 */
export const MANAGED_PORT_MIN = 47000;
export const MANAGED_PORT_MAX = 47099;

/**
 * Sysctl for the workspace container that keeps the kernel from giving a
 * managed port to an outgoing connection: the range lies inside Linux's default
 * `ip_local_port_range`, and a connection holding one of its ports makes the
 * managed process fail with EADDRINUSE. Listening on them stays possible.
 */
export const RESERVED_PORTS_SYSCTL = {
  key: 'net.ipv4.ip_local_reserved_ports',
  value: `${MANAGED_PORT_MIN}-${MANAGED_PORT_MAX}`,
};

/** Host-side path of a managed process's launch config. */
export function managedLaunchConfigPath(
  name: string,
  app: string,
  home?: string,
): string {
  return path.join(
    containerDir(name, home),
    MANAGED_APPS_DIR,
    app,
    LAUNCH_FILENAME,
  );
}

/** Names of the managed processes that have a launch config, sorted. */
export async function listManagedApps(
  name: string,
  home?: string,
): Promise<string[]> {
  const root = path.join(containerDir(name, home), MANAGED_APPS_DIR);
  let entries;
  try {
    entries = await fs.readdir(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    try {
      await fs.access(path.join(root, e.name, LAUNCH_FILENAME));
      out.push(e.name);
    } catch {
      // a directory without a launch config is not a managed process
    }
  }
  return out.sort();
}

/** A managed process's launch config, or undefined when absent or unreadable. */
export async function readManagedLaunchConfig(
  name: string,
  app: string,
  home?: string,
): Promise<LaunchConfig | undefined> {
  try {
    const raw = JSON.parse(
      await fs.readFile(managedLaunchConfigPath(name, app, home), 'utf8'),
    ) as { version?: number; targets?: LaunchConfig['configurations'] };
    if (!Array.isArray(raw.targets)) return undefined;
    return { version: raw.version ?? 1, configurations: raw.targets };
  } catch {
    return undefined;
  }
}

/** One managed process with the port of its first target: what the proxy routes. */
export interface ManagedRoute {
  app: string;
  port: number;
}

/** Every managed process that declares a port, read from disk. */
export async function managedRoutes(
  name: string,
  home?: string,
): Promise<ManagedRoute[]> {
  const out: ManagedRoute[] = [];
  for (const app of await listManagedApps(name, home)) {
    const port = (await readManagedLaunchConfig(name, app, home))
      ?.configurations[0]?.port;
    if (typeof port === 'number') out.push({ app, port });
  }
  return out;
}

/**
 * The lowest port of the managed range not in `taken`, or undefined when the
 * range is full.
 */
export function lowestFreeManagedPort(
  taken: ReadonlySet<number>,
): number | undefined {
  for (let p = MANAGED_PORT_MIN; p <= MANAGED_PORT_MAX; p++) {
    if (!taken.has(p)) return p;
  }
  return undefined;
}

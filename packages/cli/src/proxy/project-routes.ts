import { promises as fs } from 'node:fs';
import path from 'node:path';
import { readConfig } from '../config/io.js';
import {
  projectCandidates,
  readLaunchConfig,
} from '../config/launch-config.js';
import { managedRoutes } from '../config/managed-apps.js';
import {
  containerConfigPath,
  containerConfigsDir,
  containerDir,
  monocerosHome,
} from '../config/paths.js';
import { solutionConfigToCreateOptions } from '../config/transform.js';
import type { HttpService } from '../config/http-services.js';

/**
 * Routes for the builder's projects (#155): every project under `projects/`
 * whose `.monoceros/launch.json` declares a port gets
 *
 *   - `<name>-<project>.localhost`        → the first target with a port
 *   - `<name>-<project>-<port>.localhost` → each port of the project
 *
 * `<project>` is the directory under `projects/` (a `/` in a nested repository
 * path becomes `-`), never the repo name. A project is looked for in two
 * places: directly under `projects/`, and at every repository path from the
 * yml. No recursive search, so the host-side watcher only needs these places.
 * A feature's managed process is one more address the routes are checked
 * against.
 *
 * The routes are additive: exact hosts only, so they cannot shadow the
 * workbench's existing addresses. A project whose host collides with another
 * address of the same home gets no route; `apply` aborts on it, the daemon
 * leaves it out and `check` / `list-apps` report it.
 */

export interface ProjectRoute {
  /** Path under `projects/`, e.g. `shop` or `apps/web`. */
  project: string;
  /** The host label, `shop` or `apps-web`. */
  label: string;
  /** Ports of the project's targets in declared order, first = default. */
  ports: number[];
}

export interface RouteCollision {
  /** Path under `projects/` that gets no route. */
  project: string;
  /** The host it wanted. */
  host: string;
  /** Who else holds that host, e.g. `the workbench acme-shop`. */
  theirs: string;
}

export interface RouteTable {
  /** Projects that get a route, collisions left out. */
  projects: ProjectRoute[];
  collisions: RouteCollision[];
}

/** The host label of a project path: `apps/web` → `apps-web`. */
export function projectLabel(project: string): string {
  return project.replaceAll('/', '-');
}

/** The projects in the candidate places whose launch config declares a port. */
export async function readProjectRoutes(
  name: string,
  home: string,
  repoPaths: readonly string[],
): Promise<ProjectRoute[]> {
  const out: ProjectRoute[] = [];
  for (const project of await projectCandidates(
    containerDir(name, home),
    repoPaths,
  )) {
    let cfg;
    try {
      cfg = await readLaunchConfig(name, project, home);
    } catch {
      continue; // malformed: `check` reports it, no route meanwhile
    }
    const ports: number[] = [];
    for (const t of cfg?.configurations ?? []) {
      if (typeof t.port === 'number' && !ports.includes(t.port)) {
        ports.push(t.port);
      }
    }
    if (ports.length > 0) {
      out.push({ project, label: projectLabel(project), ports });
    }
  }
  return out;
}

/** The hosts (without `.localhost`) a project route claims. */
export function projectHosts(name: string, route: ProjectRoute): string[] {
  return [
    `${name}-${route.label}`,
    ...route.ports.map((p) => `${name}-${route.label}-${p}`),
  ];
}

/**
 * Every address a project's target answers on: the project's own one first,
 * then the one a port declared in the yml has. Empty when the proxy has no
 * route for it.
 */
export function targetUrls(
  name: string,
  project: string,
  port: number,
  routes: {
    projects: readonly ProjectRoute[];
    ports: readonly number[];
    hostPort: number;
  },
): string[] {
  const hosts: string[] = [];
  const route = routes.projects.find((r) => r.project === project);
  if (route?.ports.includes(port)) {
    const host = `${name}-${route.label}`;
    hosts.push(route.ports[0] === port ? host : `${host}-${port}`);
  }
  if (routes.ports.includes(port)) hosts.push(`${name}-${port}`);
  const suffix = routes.hostPort === 80 ? '' : `:${routes.hostPort}`;
  return hosts.map((h) => `http://${h}.localhost${suffix}`);
}

/** Where `writeRouteInfo` puts the routes, relative to the workspace root. */
export const ROUTE_INFO = path.join('.monoceros', 'routes.json');

/**
 * Tell the container which addresses exist. `monoceros-ctl start` prints the
 * address of what it started, and neither the yml nor Traefik's host port is
 * visible in there. Written on every route change, so `add-port` and
 * `remove-port` show without an `apply`. No-op before the first `apply`.
 */
export async function writeRouteInfo(
  name: string,
  home: string,
  info: { hostPort: number; ports: readonly number[] },
): Promise<void> {
  const root = containerDir(name, home);
  try {
    await fs.access(root);
  } catch {
    return;
  }
  const { projects, collisions } = await routeTable(name, home, {
    ports: [...info.ports],
  });
  const file = path.join(root, ROUTE_INFO);
  const body = `${JSON.stringify(
    {
      hostPort: info.hostPort,
      ports: info.ports,
      projects: projects.map((r) => r.project),
      collisions: collisions.map((c) => c.project),
    },
    null,
    2,
  )}\n`;
  if ((await fs.readFile(file, 'utf8').catch(() => '')) === body) return;
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, body);
}

interface Facts {
  ports: number[];
  /** Every service of the yml, `httpPort` or not. */
  services: { name: string; httpPort?: number }[];
  repoPaths: string[];
}

async function readFacts(name: string, home: string): Promise<Facts> {
  try {
    const parsed = await readConfig(containerConfigPath(name, home));
    const o = solutionConfigToCreateOptions(parsed.config);
    return {
      ports: o.ports ?? [],
      services: o.services,
      repoPaths: (o.repos ?? []).map((r) => r.path),
    };
  } catch {
    return { ports: [], services: [], repoPaths: [] };
  }
}

interface Claim {
  host: string;
  owner: string;
}

/** Every host a workbench holds, its projects included (raw, unchecked). */
async function claimsOf(
  name: string,
  home: string,
  facts: Facts,
  projects: readonly ProjectRoute[],
): Promise<Claim[]> {
  // The bare name counts whether or not a port is declared: it is the
  // workbench's own address the moment it gets one.
  const claims: Claim[] = [{ host: name, owner: `the workbench ${name}` }];
  for (const p of facts.ports) {
    claims.push({ host: `${name}-${p}`, owner: `port ${p} of ${name}` });
  }
  for (const s of facts.services) {
    if (typeof s.httpPort === 'number') {
      claims.push({
        host: `${name}-${s.name}`,
        owner: `the service ${s.name} of ${name}`,
      });
    }
  }
  for (const m of await managedRoutes(name, home)) {
    claims.push({ host: `${name}-${m.app}`, owner: `${m.app} of ${name}` });
  }
  for (const r of projects) {
    for (const host of projectHosts(name, r)) {
      claims.push({ host, owner: `projects/${r.project} of ${name}` });
    }
  }
  return claims;
}

/** Names of the other workbenches in the same home. */
async function otherWorkbenches(name: string, home: string): Promise<string[]> {
  try {
    return (await fs.readdir(containerConfigsDir(home)))
      .filter((f) => f.endsWith('.yml'))
      .map((f) => f.slice(0, -'.yml'.length))
      .filter((n) => n !== name)
      .sort();
  } catch {
    return [];
  }
}

/** Why a project's own name already rules out a route, if it does. */
function reservedClash(
  name: string,
  route: ProjectRoute,
  services: Facts['services'],
): RouteCollision | undefined {
  const host = `${name}-${route.label}.localhost`;
  if (/^\d+$/.test(route.label)) {
    return {
      project: route.project,
      host,
      theirs: `port ${route.label} of ${name}, as every all-digit name does`,
    };
  }
  const svc = services.find((s) => s.name === route.label);
  if (svc) {
    return {
      project: route.project,
      host,
      theirs: `the service ${svc.name} of ${name}`,
    };
  }
  return undefined;
}

/**
 * The project routes of a workbench and the collisions that keep some of them
 * out. Checked against the workbench's own addresses, against each other and
 * against every other workbench of the same home (the proxy serves one home
 * at a time, so the other home never competes).
 *
 * The workbench's facts come from its yml; `ports` and `httpServices` override
 * them for a caller that already holds the current values.
 */
export async function routeTable(
  name: string,
  home: string = monocerosHome(),
  override: { ports?: number[]; httpServices?: readonly HttpService[] } = {},
): Promise<RouteTable> {
  const facts = await readFacts(name, home);
  if (override.ports) facts.ports = override.ports;
  if (override.httpServices) {
    const routed = new Map(override.httpServices.map((s) => [s.name, s.port]));
    facts.services = [
      ...facts.services
        .filter((s) => !routed.has(s.name))
        .map((s) => ({ name: s.name })),
      ...override.httpServices.map((s) => ({ name: s.name, httpPort: s.port })),
    ];
  }
  const projects = await readProjectRoutes(name, home, facts.repoPaths);
  if (projects.length === 0) return { projects: [], collisions: [] };

  const own = (await claimsOf(name, home, facts, [])).map((c) => ({
    ...c,
    project: undefined as string | undefined,
  }));
  for (const r of projects) {
    for (const host of projectHosts(name, r)) {
      own.push({
        host,
        owner: `projects/${r.project} of ${name}`,
        project: r.project,
      });
    }
  }
  const others: Claim[] = [];
  for (const other of await otherWorkbenches(name, home)) {
    const f = await readFacts(other, home);
    const p = await readProjectRoutes(other, home, f.repoPaths);
    others.push(...(await claimsOf(other, home, f, p)));
  }

  const collisions: RouteCollision[] = [];
  for (const r of projects) {
    const reserved = reservedClash(name, r, facts.services);
    if (reserved) {
      collisions.push(reserved);
      continue;
    }
    const hit = projectHosts(name, r)
      .map((host) => ({
        host,
        other:
          own.find((c) => c.host === host && c.project !== r.project) ??
          others.find((c) => c.host === host),
      }))
      .find((h) => h.other);
    if (hit?.other) {
      collisions.push({
        project: r.project,
        host: `${hit.host}.localhost`,
        theirs: hit.other.owner,
      });
    }
  }
  const out = new Set(collisions.map((c) => c.project));
  return { projects: projects.filter((r) => !out.has(r.project)), collisions };
}

/** One line per collision, naming both sides. */
export function describeCollision(name: string, c: RouteCollision): string {
  return `projects/${c.project} of ${name} gets no address, because ${c.host} already belongs to ${c.theirs}.`;
}

/** The `apply` abort: both sides of each collision, and the way out. */
export function formatRouteCollisions(
  name: string,
  collisions: readonly RouteCollision[],
): string {
  return [
    `Some projects would get an address on the proxy that is already taken:`,
    ...collisions.map((c) => `  ${describeCollision(name, c)}`),
    `Rename the directory. For a cloned repository, add it under another path with \`monoceros add-repo ${name} <url> --path <dir>\` and drop the old entry with \`monoceros remove-repo ${name} <url>\`.`,
  ].join('\n');
}

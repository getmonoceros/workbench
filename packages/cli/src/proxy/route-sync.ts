import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { readMachineSettings } from '../config/global.js';
import { httpServices, type HttpService } from '../config/http-services.js';
import { readConfig } from '../config/io.js';
import {
  LAUNCH_DIRNAME,
  LAUNCH_FILENAME,
  projectCandidates,
} from '../config/launch-config.js';
import {
  containerConfigPath,
  containerDir,
  monocerosHome,
} from '../config/paths.js';
import { solutionConfigToCreateOptions } from '../config/transform.js';
import { composeProjectName } from '../devcontainer/compose.js';
import {
  findRunningContainerByLocalFolder,
  type ContainerExec,
  type DockerLookupExec,
} from '../devcontainer/locate-running.js';
import {
  findWorkbooks,
  hasWorkbookFeature,
  listWorkbooks,
  provisionWorkbooks,
  type Workbook,
} from '../workbook/provision.js';
import { dynamicConfigPath, syncDynamicConfig } from './dynamic.js';
import {
  attachWorkbenchToProxy,
  ensureProxy,
  type DockerExec as ProxyDockerExec,
} from './index.js';
import { routeTable } from './project-routes.js';
import { managedRoutes } from '../config/managed-apps.js';

/**
 * Bring a workbench's routes and Workbook viewers in line with what is on
 * disk (#155, #157), without an `apply`. One function for every caller: the
 * host-side daemon when a project or a Workbook appears, `status` / `check` /
 * `shell` / `open` / `run` to catch up after a restart without the CLI, and
 * `apply` itself.
 *
 *   1. A Workbook that appeared gets its managed launch config and its viewer
 *      is started; one that disappeared has its viewer stopped and its config
 *      removed (`provisionWorkbooks`). Needs the running container.
 *   2. The dynamic config is rewritten: declared ports, exposed services,
 *      managed processes and project routes.
 *   3. When it changed and holds a managed process or a project, the proxy is
 *      ensured and the workspace joins its network, so a workbench without a
 *      declared port does not answer 502.
 */

export interface RouteSyncOptions {
  name: string;
  home?: string;
  /**
   * Re-provision every Workbook, start every viewer and refresh the proxy
   * even when nothing changed. `apply`, after the container was recreated.
   */
  always?: boolean;
  /** Progress lines; silent by default. */
  log?: (line: string) => void;
  /** Runs `monoceros-ctl` in the container; output is captured by default. */
  exec?: ContainerExec;
  lookupDocker?: DockerLookupExec;
  proxyDocker?: ProxyDockerExec;
}

export interface RouteSyncResult {
  workbooks: Workbook[];
  /** Managed viewers started by this sync. */
  started: string[];
  /** Managed viewers stopped and removed by this sync. */
  removed: string[];
  /** Whether a routes file is left. */
  routed: boolean;
}

/** `docker exec` as `node` with the output captured, for background callers. */
export const quietContainerExec: ContainerExec = (containerId, argv) =>
  new Promise((resolve, reject) => {
    const child = spawn(
      'docker',
      ['exec', '-u', 'node', containerId, ...argv],
      {
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => (stdout += d.toString()));
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
    child.on('error', reject);
    child.on('exit', (code) =>
      resolve({ exitCode: code ?? 0, stdout, stderr }),
    );
  });

async function readOrNull(file: string): Promise<string | null> {
  try {
    return await fs.readFile(file, 'utf8');
  } catch {
    return null;
  }
}

export async function syncRoutes(
  opts: RouteSyncOptions,
): Promise<RouteSyncResult> {
  const { name } = opts;
  const home = opts.home ?? monocerosHome();
  const root = containerDir(name, home);
  const log = opts.log ?? (() => {});
  const exec = opts.exec ?? quietContainerExec;
  const parsed = await readConfig(containerConfigPath(name, home));
  const o = solutionConfigToCreateOptions(parsed.config);
  const ports = o.ports ?? [];
  const services = httpServices(o.services);
  const repos = o.repos ?? [];

  let containerId: string | null | undefined;
  const runningId = async (): Promise<string | null> => {
    if (containerId === undefined) {
      containerId = await findRunningContainerByLocalFolder(root, {
        ...(opts.lookupDocker ? { docker: opts.lookupDocker } : {}),
      });
    }
    return containerId;
  };
  const ctl = async (id: string, args: string[]): Promise<void> => {
    const r = await exec(id, ['monoceros-ctl', ...args]);
    if (r.exitCode !== 0) {
      throw new Error(
        `monoceros-ctl ${args.join(' ')} exited ${r.exitCode}${r.stderr?.trim() ? `: ${r.stderr.trim()}` : ''}`,
      );
    }
  };

  // 1. Workbooks. Only touched when the set on disk differs from the managed
  //    configs (or for apply), so a sync with nothing new needs no docker.
  const enabled = hasWorkbookFeature(o.features);
  const before = await listWorkbooks(name, home);
  const wanted = enabled ? await findWorkbooks(root, repos) : [];
  const had = new Set(before.map((w) => w.project));
  const differs = wanted.length !== had.size || wanted.some((p) => !had.has(p));
  let workbooks = before;
  let fresh: Workbook[] = [];
  const removed: string[] = [];
  let id: string | null = null;
  if ((opts.always && (enabled || before.length > 0)) || differs) {
    id = await runningId();
    if (id) {
      const containerId = id;
      const res = await provisionWorkbooks({
        name,
        home,
        repos,
        declaredPorts: ports,
        enabled,
        onRemove: (app) => ctl(containerId, ['stop', app]).catch(() => {}),
      });
      workbooks = res.workbooks;
      removed.push(...res.removed);
      fresh = opts.always
        ? workbooks
        : workbooks.filter((w) => !had.has(w.project));
    }
  }

  // 2. Routes.
  const file = dynamicConfigPath(name, { monocerosHome: home });
  const prev = await readOrNull(file);
  const routed = await syncDynamicConfig(name, ports, {
    monocerosHome: home,
    services,
  });
  const changed = (await readOrNull(file)) !== prev;

  // 3. The proxy, and the workspace on its network. Declared ports and
  //    exposed services get both from `apply` / `start` already; a managed
  //    process or a project may sit on a workbench that has neither.
  if (
    routed &&
    (changed || opts.always) &&
    ((await managedRoutes(name, home)).length > 0 ||
      (await routeTable(name, home, { ports, httpServices: services })).projects
        .length > 0)
  ) {
    const { hostPort } = await readMachineSettings({
      monocerosHome: home,
      notify: () => {},
    });
    await ensureProxy({
      ...(opts.proxyDocker ? { docker: opts.proxyDocker } : {}),
      monocerosHome: home,
      hostPort,
      logger: { info: () => {}, warn: () => {} },
    });
    if (await runningId()) {
      await attachWorkbenchToProxy(
        {
          name,
          composeProject: composeProjectName(root),
          hasPorts: true,
          services: [],
        },
        { ...(opts.proxyDocker ? { docker: opts.proxyDocker } : {}) },
      );
    }
  }

  if (removed.length > 0)
    log(`Workbook viewers removed: ${removed.join(', ')}`);
  const started: string[] = [];
  if (id && fresh.length > 0) {
    log('starting the Workbook viewers…');
    for (const wb of fresh) {
      await ctl(id, ['start', wb.app]);
      started.push(wb.app);
    }
  }
  return { workbooks, started, removed, routed };
}

/**
 * Whether the workspace container itself has a route on the proxy: a declared
 * port, a managed process (a Workbook viewer, ADR 0069) or a project with a
 * launch config. `start` brings the proxy up and joins the workspace for any of
 * them, so a workbench whose only route is its Workbook viewer answers again
 * after the proxy was removed, as it does after `apply`.
 */
export async function workspaceIsRouted(
  name: string,
  ports: readonly number[],
  services: readonly HttpService[],
  home: string = monocerosHome(),
): Promise<boolean> {
  if (ports.length > 0) return true;
  if ((await managedRoutes(name, home)).length > 0) return true;
  const table = await routeTable(name, home, {
    ports: [...ports],
    httpServices: services,
  });
  return table.projects.length > 0;
}

/**
 * A cheap fingerprint of everything a sync reads from the workspace: the yml,
 * and in each place a project is looked for, its launch config and whether it
 * holds a `.workbook/`. Polled by the daemon; a handful of `stat`s, no walk.
 */
export async function routeSignature(
  name: string,
  home: string = monocerosHome(),
): Promise<string> {
  const root = containerDir(name, home);
  const yml = containerConfigPath(name, home);
  const parts: string[] = [];
  let repoPaths: string[] = [];
  try {
    const st = await fs.stat(yml);
    parts.push(`yml:${st.mtimeMs}:${st.size}`);
    repoPaths = await repoPathsFor(yml, st.mtimeMs);
  } catch {
    parts.push('yml:-');
  }
  for (const project of await projectCandidates(root, repoPaths)) {
    const dir = path.join(root, 'projects', project);
    let launch = '-';
    try {
      const st = await fs.stat(path.join(dir, LAUNCH_DIRNAME, LAUNCH_FILENAME));
      launch = `${st.mtimeMs}:${st.size}`;
    } catch {
      // no launch config
    }
    let workbook = false;
    try {
      workbook = (await fs.stat(path.join(dir, '.workbook'))).isDirectory();
    } catch {
      // no Workbook
    }
    parts.push(`${project}:${launch}:${workbook ? 'wb' : ''}`);
  }
  return parts.join('\n');
}

const repoPathCache = new Map<string, { mtime: number; paths: string[] }>();

/** The yml's repository paths, parsed again only when the yml changed. */
async function repoPathsFor(yml: string, mtime: number): Promise<string[]> {
  const hit = repoPathCache.get(yml);
  if (hit?.mtime === mtime) return hit.paths;
  const parsed = await readConfig(yml);
  const paths = (solutionConfigToCreateOptions(parsed.config).repos ?? []).map(
    (r) => r.path,
  );
  repoPathCache.set(yml, { mtime, paths });
  return paths;
}

/**
 * Poll the route signature and run `sync` whenever it changes, the first time
 * right away. One sync at a time; a failed one is retried on the next tick.
 */
export function watchRoutes(opts: {
  name: string;
  home: string;
  sync: () => Promise<unknown>;
  intervalMs?: number;
}): { dispose: () => void } {
  let last: string | undefined;
  let busy = false;
  const tick = async (): Promise<void> => {
    if (busy) return;
    busy = true;
    try {
      const sig = await routeSignature(opts.name, opts.home);
      if (sig !== last) {
        await opts.sync();
        last = sig;
      }
    } catch {
      // retried on the next tick
    } finally {
      busy = false;
    }
  };
  void tick();
  const timer = setInterval(() => void tick(), opts.intervalMs ?? 1000);
  return { dispose: () => clearInterval(timer) };
}

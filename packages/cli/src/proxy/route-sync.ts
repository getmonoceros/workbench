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
  appsScript,
  parseAppsOutput,
  provisionFeatureProcesses,
} from '../features/processes.js';
import { MANAGED_APPS_DIR, listManagedApps } from '../config/managed-apps.js';
import { dynamicConfigPath, syncDynamicConfig } from './dynamic.js';
import {
  attachWorkbenchToProxy,
  ensureProxy,
  isProxyRunning,
  type DockerExec as ProxyDockerExec,
} from './index.js';
import {
  HostPortHeldError,
  preflightHostPort,
  type PortProbe,
} from './port-check.js';
import { routeTable, writeRouteInfo } from './project-routes.js';
import { managedRoutes } from '../config/managed-apps.js';

/** Where the sync keeps the signature of the last `apps.d` run. */
const APPS_SIGNATURE = path.join(MANAGED_APPS_DIR, '.signature');

/**
 * Bring a workbench's routes and feature processes in line with what is on
 * disk (#155, ADR 0074), without an `apply`. One function for every caller:
 * the host-side daemon when a project changes, `status` / `check` / `shell` /
 * `open` / `run` to catch up after a restart without the CLI, and `apply`
 * itself.
 *
 *   1. The features' `apps.d` scripts say which processes they want; a new
 *      one gets its managed launch config and is started, one no longer
 *      declared is stopped and its config removed. Needs the running
 *      container, and runs only when the workspace changed since the last
 *      run (or for apply).
 *   2. The dynamic config is rewritten: declared ports, exposed services,
 *      managed processes and project routes. `monoceros-ctl` gets the same
 *      facts in `.monoceros/routes.json`.
 *   3. When it changed and holds a managed process or a project, the proxy is
 *      ensured and the workspace joins its network, so a workbench without a
 *      declared port does not answer 502. A proxy that is gone or stopped is
 *      brought back for any running workbench with a route, changed or not:
 *      without it every address is dead and nothing else would notice.
 */

export interface RouteSyncOptions {
  name: string;
  home?: string;
  /**
   * Ask every `apps.d` script, start every feature process and refresh the
   * proxy even when nothing changed. `apply`, after the container was
   * recreated.
   */
  always?: boolean;
  /** Progress lines; silent by default. */
  log?: (line: string) => void;
  /** Runs `monoceros-ctl` in the container; output is captured by default. */
  exec?: ContainerExec;
  /** Runs the `apps.d` scripts; must capture stdout. */
  captureExec?: ContainerExec;
  lookupDocker?: DockerLookupExec;
  proxyDocker?: ProxyDockerExec;
  /** Host-port probe before the proxy is started; tests inject one. */
  portProbe?: PortProbe;
  /** Told when the sync had to create the proxy; silent by default. */
  onProxyStarted?: (message: string) => void;
}

/** Why the proxy is down, as `status` and `check` print it. */
export interface ProxyProblem {
  what: string;
  fix: string;
}

/** The proxy is not running and could not be started. */
export class ProxyUnavailableError extends Error {
  constructor(readonly problem: ProxyProblem) {
    super(`${problem.what} ${problem.fix}`);
    this.name = 'ProxyUnavailableError';
  }
}

export interface RouteSyncResult {
  /** Feature processes started by this sync. */
  started: string[];
  /** Feature processes stopped and removed by this sync. */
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

/** Start the proxy, or throw a `ProxyUnavailableError` that says why not. */
async function startProxy(
  opts: RouteSyncOptions,
  home: string,
  hostPort: number,
): Promise<void> {
  const docker = opts.proxyDocker ? { docker: opts.proxyDocker } : {};
  try {
    await preflightHostPort(hostPort, {
      ...docker,
      ...(opts.portProbe ? { portProbe: opts.portProbe } : {}),
    });
    await ensureProxy({
      ...docker,
      monocerosHome: home,
      hostPort,
      logger: { info: opts.onProxyStarted ?? (() => {}), warn: () => {} },
    });
  } catch (err) {
    const down = 'The proxy is not running, so no .localhost address answers.';
    const again = `Then run \`monoceros status ${opts.name}\`, which starts the proxy.`;
    throw new ProxyUnavailableError(
      err instanceof HostPortHeldError
        ? {
            what: `${down} Monoceros cannot start it, because ${err.reason}.`,
            fix: `${err.remedy} ${again}`,
          }
        : {
            what: `${down} Monoceros cannot start it, because Docker reports: ${err instanceof Error ? err.message : String(err)}`,
            fix: `Fix the cause Docker names. ${again}`,
          },
    );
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
        `\`monoceros-ctl ${args.join(' ')}\` failed in the container with exit code ${r.exitCode}${r.stderr?.trim() ? `: ${r.stderr.trim()}` : '.'}`,
      );
    }
  };

  // 1. Feature processes. Only asked when the workspace changed since the
  //    last run (or for apply), so a sync with nothing new needs no docker.
  //    A workbench without features and without managed processes has none.
  const removed: string[] = [];
  let fresh: string[] = [];
  let id: string | null = null;
  const hasFeatures = Object.keys(o.features ?? {}).length > 0;
  const managed = await listManagedApps(name, home);
  if (hasFeatures || managed.length > 0) {
    const sigFile = path.join(root, APPS_SIGNATURE);
    const sig = await routeSignature(name, home);
    if (opts.always || (await readOrNull(sigFile)) !== sig) {
      id = await runningId();
      if (id) {
        const containerId = id;
        const r = await (opts.captureExec ?? quietContainerExec)(id, [
          'bash',
          '-c',
          appsScript(`/workspaces/${name}`),
        ]);
        const apps = parseAppsOutput(r.stdout ?? '');
        for (const problem of apps.problems) log(problem);
        const res = await provisionFeatureProcesses({
          name,
          home,
          declaredPorts: ports,
          apps,
          onRemove: (app) => ctl(containerId, ['stop', app]).catch(() => {}),
        });
        removed.push(...res.removed);
        fresh = opts.always ? res.processes : res.added;
        await fs.mkdir(path.dirname(sigFile), { recursive: true });
        await fs.writeFile(sigFile, sig);
      }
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
  const { hostPort } = await readMachineSettings({
    monocerosHome: home,
    notify: () => {},
  });
  await writeRouteInfo(name, home, { hostPort, ports });

  // 3. The proxy, and the workspace on its network. Declared ports and
  //    exposed services get both from `apply` / `start` already; a managed
  //    process or a project may sit on a workbench that has neither. A proxy
  //    that is gone is brought back for all of them, while the workbench runs.
  //    A failure is held back until the feature processes are started.
  let proxyError: unknown;
  if (routed) {
    const proxy = opts.proxyDocker ? { docker: opts.proxyDocker } : {};
    try {
      const gone = !(await isProxyRunning(proxy)) && (await runningId());
      if (
        gone ||
        ((changed || opts.always) &&
          // Without the declared ports: is there a process or a project?
          (await workspaceIsRouted(name, [], services, home)))
      ) {
        await startProxy(opts, home, hostPort);
        if (await runningId()) {
          await attachWorkbenchToProxy(
            {
              name,
              composeProject: composeProjectName(root),
              hasPorts: await workspaceIsRouted(name, ports, services, home),
              services: gone ? services.map((s) => s.name) : [],
            },
            proxy,
          );
        }
      }
    } catch (err) {
      proxyError = err;
    }
  }

  if (removed.length > 0)
    log(
      `Monoceros stopped ${removed.join(', ')}, because no feature declares ${removed.length === 1 ? 'it' : 'them'} any more.`,
    );
  const started: string[] = [];
  if (id && fresh.length > 0) {
    log('starting the feature processes…');
    for (const app of fresh) {
      await ctl(id, ['start', app]);
      started.push(app);
    }
  }
  if (proxyError) throw proxyError;
  return { started, removed, routed };
}

/**
 * Whether the workspace container itself has a route on the proxy: a declared
 * port, a managed process (a feature's server, ADR 0069) or a project with a
 * launch config. `start` brings the proxy up and joins the workspace for any of
 * them, so a workbench whose only route is a feature's server answers again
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
 * and in each place a project is looked for, its launch config and the names
 * of its top-level entries, which is where a feature's `apps.d` script looks.
 * Polled by the daemon; a handful of `stat`s and `readdir`s, no walk.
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
    let entries = '';
    try {
      entries = (await fs.readdir(dir)).sort().join('/');
    } catch {
      // not there (yet)
    }
    parts.push(`${project}:${launch}:${entries}`);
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

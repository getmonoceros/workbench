import { promises as fs } from 'node:fs';
import path from 'node:path';
import { containerDir } from '../config/paths.js';
import {
  listApps,
  projectCandidates,
  readLaunchConfig,
} from '../config/launch-config.js';
import {
  MANAGED_APPS_DIR,
  listManagedApps,
  lowestFreeManagedPort,
  managedLaunchConfigPath,
  readManagedLaunchConfig,
} from '../config/managed-apps.js';
import type { GitUser, RepoEntry } from '../create/types.js';
import { matchMonocerosFeature } from '../util/ref.js';

/**
 * The `workbook` feature's share of `apply` (#157): one Monoceros-managed
 * process per Workbook, the viewer, started from the image (ADR 0069).
 *
 * A Workbook is a `.workbook/` directly inside a directory under `projects/`
 * or inside a repository path from the yml (`add-repo --path apps/web`). No
 * recursive search: those are the two ways a project comes in, and it keeps
 * the lookup cheap and predictable.
 *
 * Its managed app is `workbook-<project>` (a `/` in a nested path becomes
 * `-`), so the proxy routes it as `<name>-workbook-<project>.localhost`.
 */

export const WORKBOOK_FEATURE = 'workbook';
const APP_PREFIX = 'workbook-';

/** Where the feature installs the viewer, root-owned and read-only. */
export const VIEWER_DIR = '/usr/local/lib/node_modules/@getmonoceros/workbook';

export interface Workbook {
  /** Path under `projects/`, e.g. `shop` or `apps/web`. */
  project: string;
  /** Managed app name, `workbook-<project>`. */
  app: string;
  port: number;
}

/** Whether the yml carries the workbook feature. */
export function hasWorkbookFeature(
  features: Record<string, unknown> | undefined,
): boolean {
  return Object.keys(features ?? {}).some(
    (ref) => matchMonocerosFeature(ref)?.name === WORKBOOK_FEATURE,
  );
}

export function workbookAppName(project: string): string {
  return `${APP_PREFIX}${project.replaceAll('/', '-')}`;
}

/** The projects that hold a `.workbook/`, in the two places it is looked for. */
export async function findWorkbooks(
  root: string,
  repos: readonly RepoEntry[],
): Promise<string[]> {
  const projectsDir = path.join(root, 'projects');
  const out: string[] = [];
  for (const project of await projectCandidates(
    root,
    repos.map((r) => r.path),
  )) {
    try {
      const st = await fs.stat(path.join(projectsDir, project, '.workbook'));
      if (st.isDirectory()) out.push(project);
    } catch {
      // no Workbook here
    }
  }
  return out.sort();
}

/** `user.name` / `user.email` from a git config file, or undefined. */
export async function readGitIdentity(
  file: string,
): Promise<GitUser | undefined> {
  let text: string;
  try {
    text = await fs.readFile(file, 'utf8');
  } catch {
    return undefined;
  }
  let inUser = false;
  const user: Partial<GitUser> = {};
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    const section = /^\[([^\]]+)\]$/.exec(line);
    if (section) {
      inUser = section[1]!.trim().toLowerCase() === 'user';
      continue;
    }
    if (!inUser) continue;
    const kv = /^(name|email)\s*=\s*(.*)$/i.exec(line);
    if (kv) user[kv[1]!.toLowerCase() as 'name' | 'email'] = kv[2]!.trim();
  }
  return user.name || user.email
    ? { name: user.name ?? '', email: user.email ?? '' }
    : undefined;
}

export interface ProvisionOptions {
  name: string;
  home: string;
  repos: readonly RepoEntry[];
  /** `routing.ports` of the yml: never handed to a viewer. */
  declaredPorts: readonly number[];
  /** Whether the feature is in the yml; without it every viewer goes. */
  enabled: boolean;
  /**
   * Called for a managed Workbook app before its launch config is removed,
   * while `monoceros-ctl stop` can still read it.
   */
  onRemove?: (app: string) => Promise<void>;
}

export interface ProvisionResult {
  workbooks: Workbook[];
  /** Managed Workbook apps whose launch config was removed. */
  removed: string[];
}

/**
 * Write one managed launch config per Workbook, and remove the ones whose
 * Workbook (or the whole feature) is gone. A port once assigned stays, so the
 * address survives restarts and later applies; a new one is the lowest free
 * in the managed range, skipping the yml's ports, every port in a project's
 * launch config and every port another managed process holds.
 *
 * `WORKBOOK_ME` comes from the repository's own `git.user` when the yml sets
 * one, otherwise from the workbench identity in `.monoceros/gitconfig`.
 */
export async function provisionWorkbooks(
  opts: ProvisionOptions,
): Promise<ProvisionResult> {
  const root = containerDir(opts.name, opts.home);
  const projects = opts.enabled ? await findWorkbooks(root, opts.repos) : [];
  const wanted = new Map(projects.map((p) => [workbookAppName(p), p]));

  const removed: string[] = [];
  const existing = await listManagedApps(opts.name, opts.home);
  for (const app of existing) {
    if (!app.startsWith(APP_PREFIX) || wanted.has(app)) continue;
    await opts.onRemove?.(app);
    await fs.rm(path.join(root, MANAGED_APPS_DIR, app), {
      recursive: true,
      force: true,
    });
    removed.push(app);
  }

  const taken = new Set<number>(opts.declaredPorts);
  for (const app of await listApps(opts.name, opts.home)) {
    try {
      const cfg = await readLaunchConfig(opts.name, app, opts.home);
      for (const t of cfg?.configurations ?? []) {
        if (typeof t.port === 'number') taken.add(t.port);
      }
    } catch {
      // a malformed project launch config is `check`'s business
    }
  }
  // Every managed port that is not reassigned below keeps its claim.
  const kept = new Map<string, number>();
  for (const app of await listManagedApps(opts.name, opts.home)) {
    const port = (await readManagedLaunchConfig(opts.name, app, opts.home))
      ?.configurations[0]?.port;
    if (typeof port !== 'number') continue;
    if (wanted.has(app) && !taken.has(port)) kept.set(app, port);
    if (!wanted.has(app)) taken.add(port);
  }
  for (const port of kept.values()) taken.add(port);

  const workbench = await readGitIdentity(
    path.join(root, '.monoceros', 'gitconfig'),
  );
  const workbooks: Workbook[] = [];
  for (const [app, project] of wanted) {
    let port = kept.get(app);
    if (port === undefined) {
      port = lowestFreeManagedPort(taken);
      if (port === undefined) {
        throw new Error(
          `No free port left for the Workbook viewer of projects/${project}: the managed range is full.`,
        );
      }
      taken.add(port);
    }
    const identity =
      opts.repos.find((r) => r.path === project)?.gitUser ?? workbench;
    const env: Record<string, string> = {
      WORKBOOK_DIR: `/workspaces/${opts.name}/projects/${project}/.workbook`,
      HOST: '0.0.0.0',
      PORT: String(port),
    };
    const me = [identity?.name, identity?.email].filter(Boolean).join(',');
    if (me) env.WORKBOOK_ME = me;
    const config = {
      version: 1,
      targets: [
        {
          name: 'viewer',
          command: 'monoceros-workbook',
          cwd: VIEWER_DIR,
          port,
          env,
          default: true,
        },
      ],
    };
    const file = managedLaunchConfigPath(opts.name, app, opts.home);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, `${JSON.stringify(config, null, 2)}\n`);
    workbooks.push({ project, app, port });
  }
  return { workbooks, removed };
}

/** The Workbooks that have a managed viewer, read back from disk. */
export async function listWorkbooks(
  name: string,
  home?: string,
): Promise<Workbook[]> {
  const out: Workbook[] = [];
  const prefix = `/workspaces/${name}/projects/`;
  for (const app of await listManagedApps(name, home)) {
    if (!app.startsWith(APP_PREFIX)) continue;
    const t = (await readManagedLaunchConfig(name, app, home))
      ?.configurations[0];
    const dir = t?.env?.WORKBOOK_DIR;
    if (!t || typeof t.port !== 'number' || !dir?.startsWith(prefix)) continue;
    out.push({
      app,
      port: t.port,
      project: dir.slice(prefix.length).replace(/\/\.workbook$/, ''),
    });
  }
  return out;
}

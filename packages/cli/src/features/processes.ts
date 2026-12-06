import { promises as fs } from 'node:fs';
import path from 'node:path';
import { containerDir } from '../config/paths.js';
import { listApps, readLaunchConfig } from '../config/launch-config.js';
import {
  MANAGED_APPS_DIR,
  MANAGED_PORT_MAX,
  MANAGED_PORT_MIN,
  listManagedApps,
  lowestFreeManagedPort,
  managedLaunchConfigPath,
  readManagedLaunchConfig,
} from '../config/managed-apps.js';

/**
 * The processes a feature wants running (ADR 0074). A feature's install.sh
 * drops `apps.d/<feature>.sh` into the image; the script prints one JSON
 * object per process, and Monoceros turns each into a managed launch config
 * (ADR 0069): it assigns the port, writes the config, and the caller starts
 * and stops the process. The CLI knows no feature by name.
 */
export const APPS_D = '/usr/local/share/monoceros/apps.d';

/** One process as a feature's `apps.d` script declares it. */
export interface FeatureProcess {
  /** The script that declared it, `<feature>` of `apps.d/<feature>.sh`. */
  feature: string;
  /** Managed app name; starts with `<feature>-`. */
  name: string;
  command: string;
  /** Absolute, since what runs lives in the image. */
  cwd?: string;
  env: Record<string, string>;
  /** One line for the briefing: what the process is. */
  description?: string;
}

export interface AppsOutput {
  wanted: FeatureProcess[];
  /** Features whose script failed: their processes stay as they are. */
  failed: string[];
  /** Lines that were not a valid declaration, with the reason. */
  problems: string[];
}

const APP_NAME_RE = /^[a-z0-9][a-z0-9-]*$/;

/**
 * The shell that runs every `apps.d` script in the container, from the
 * workspace root, and prefixes each output line with the script's feature,
 * `<feature><TAB><json>`. A script that fails prints `<feature><TAB>!`.
 */
export function appsScript(workspace: string, hooksDir = APPS_D): string {
  return [
    `cd ${JSON.stringify(workspace)} || exit 0`,
    `for hook in ${hooksDir}/*.sh; do`,
    '  [ -f "$hook" ] || continue',
    '  feature="$(basename "$hook" .sh)"',
    '  if out="$(bash "$hook")"; then',
    `    printf '%s\\n' "$out" | while IFS= read -r line; do`,
    `      [ -n "$line" ] && printf '%s\\t%s\\n' "$feature" "$line"`,
    '    done',
    '  else',
    `    printf '%s\\t!\\n' "$feature"`,
    '  fi',
    'done',
    'exit 0',
  ].join('\n');
}

/** Parse what `appsScript` printed. Never throws. */
export function parseAppsOutput(stdout: string): AppsOutput {
  const out: AppsOutput = { wanted: [], failed: [], problems: [] };
  const seen = new Set<string>();
  for (const raw of stdout.split('\n')) {
    const tab = raw.indexOf('\t');
    if (tab < 1) continue;
    const feature = raw.slice(0, tab);
    const body = raw.slice(tab + 1).trim();
    if (body === '!') {
      if (!out.failed.includes(feature)) {
        out.failed.push(feature);
        out.problems.push(
          `The apps hook of the ${feature} feature failed, so Monoceros keeps its processes as they are.`,
        );
      }
      continue;
    }
    let decl: unknown;
    try {
      decl = JSON.parse(body);
    } catch {
      out.problems.push(
        `The ${feature} feature declared a process that is not JSON, so Monoceros skips it: ${body}`,
      );
      continue;
    }
    const p = toProcess(feature, decl);
    if (typeof p === 'string') {
      out.problems.push(
        `The ${feature} feature declared a process Monoceros cannot run: ${p}.`,
      );
      continue;
    }
    if (seen.has(p.name)) {
      out.problems.push(
        `The ${feature} feature declared ${p.name} twice; Monoceros runs it once.`,
      );
      continue;
    }
    seen.add(p.name);
    out.wanted.push(p);
  }
  return out;
}

function toProcess(feature: string, decl: unknown): FeatureProcess | string {
  if (typeof decl !== 'object' || decl === null || Array.isArray(decl)) {
    return 'the declaration is not a JSON object';
  }
  const d = decl as Record<string, unknown>;
  const name = d.name;
  if (typeof name !== 'string' || !APP_NAME_RE.test(name)) {
    return `its name ${JSON.stringify(name)} may only contain lowercase letters, digits and hyphens`;
  }
  if (!name.startsWith(`${feature}-`)) {
    return `its name ${name} does not start with ${feature}-`;
  }
  if (typeof d.command !== 'string' || d.command.trim() === '') {
    return `${name} has no command`;
  }
  if (d.cwd !== undefined && typeof d.cwd !== 'string') {
    return `the cwd of ${name} is not a string`;
  }
  const env: Record<string, string> = {};
  if (d.env !== undefined) {
    if (typeof d.env !== 'object' || d.env === null || Array.isArray(d.env)) {
      return `the env of ${name} is not an object of strings`;
    }
    for (const [k, v] of Object.entries(d.env)) {
      if (typeof v !== 'string') return `env.${k} of ${name} is not a string`;
      env[k] = v;
    }
  }
  return {
    feature,
    name,
    command: d.command,
    ...(typeof d.cwd === 'string' ? { cwd: d.cwd } : {}),
    env,
    ...(typeof d.description === 'string'
      ? { description: d.description }
      : {}),
  };
}

export interface ProvisionOptions {
  name: string;
  home: string;
  /** `routing.ports` of the yml: never handed to a managed process. */
  declaredPorts: readonly number[];
  apps: AppsOutput;
  /**
   * Called for a managed process before its launch config is removed, while
   * `monoceros-ctl stop` can still read it.
   */
  onRemove?: (app: string) => Promise<void>;
}

export interface ProvisionResult {
  /** Every managed process now configured, by name. */
  processes: string[];
  /** Processes whose config was written for the first time. */
  added: string[];
  /** Processes whose launch config was removed. */
  removed: string[];
}

/**
 * Bring the managed launch configs in line with what the `apps.d` scripts
 * declared. A process no script declares any more is removed, unless its
 * feature's script failed. A port once assigned stays, so the address
 * survives restarts and later applies; a new one is the lowest free in the
 * managed range, skipping the yml's ports, every port in a project's launch
 * config and every port another managed process holds. The process gets it as
 * `PORT`, and `HOST=0.0.0.0` so the proxy reaches it.
 */
export async function provisionFeatureProcesses(
  opts: ProvisionOptions,
): Promise<ProvisionResult> {
  const root = containerDir(opts.name, opts.home);
  const wanted = new Map(opts.apps.wanted.map((p) => [p.name, p]));
  const kept = (app: string): boolean =>
    opts.apps.failed.some((f) => app.startsWith(`${f}-`));

  const removed: string[] = [];
  for (const app of await listManagedApps(opts.name, opts.home)) {
    if (wanted.has(app) || kept(app)) continue;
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
  const ports = new Map<string, number>();
  const existing = await listManagedApps(opts.name, opts.home);
  for (const app of existing) {
    const port = (await readManagedLaunchConfig(opts.name, app, opts.home))
      ?.configurations[0]?.port;
    if (typeof port !== 'number') continue;
    if (wanted.has(app) && !taken.has(port)) ports.set(app, port);
    if (!wanted.has(app)) taken.add(port);
  }
  for (const port of ports.values()) taken.add(port);

  const added: string[] = [];
  for (const [app, p] of [...wanted].sort(([a], [b]) => a.localeCompare(b))) {
    let port = ports.get(app);
    if (port === undefined) {
      port = lowestFreeManagedPort(taken);
      if (port === undefined) {
        throw new Error(
          `Monoceros has no free port left for ${app} of the ${p.feature} feature: all ports from ${MANAGED_PORT_MIN} to ${MANAGED_PORT_MAX} are taken by other feature processes.`,
        );
      }
      taken.add(port);
    }
    if (!existing.includes(app)) added.push(app);
    const config = {
      version: 1,
      ...(p.description ? { description: p.description } : {}),
      targets: [
        {
          name: 'server',
          command: p.command,
          ...(p.cwd ? { cwd: p.cwd } : {}),
          port,
          env: { ...p.env, HOST: '0.0.0.0', PORT: String(port) },
          default: true,
        },
      ],
    };
    const file = managedLaunchConfigPath(opts.name, app, opts.home);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, `${JSON.stringify(config, null, 2)}\n`);
  }
  return { processes: [...wanted.keys()].sort(), added, removed };
}

/** A managed process as the briefing lists it. */
export interface ManagedProcessInfo {
  app: string;
  port?: number;
  description?: string;
}

/** The managed processes of a workspace, read from its directory. */
export async function readManagedProcesses(
  workspaceDir: string,
): Promise<ManagedProcessInfo[]> {
  const dir = path.join(workspaceDir, MANAGED_APPS_DIR);
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: ManagedProcessInfo[] = [];
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    try {
      const raw = JSON.parse(
        await fs.readFile(path.join(dir, e.name, 'launch.json'), 'utf8'),
      ) as { description?: unknown; targets?: { port?: unknown }[] };
      const port = raw.targets?.[0]?.port;
      out.push({
        app: e.name,
        ...(typeof port === 'number' ? { port } : {}),
        ...(typeof raw.description === 'string'
          ? { description: raw.description }
          : {}),
      });
    } catch {
      // no readable launch config: not a managed process
    }
  }
  return out.sort((a, b) => a.app.localeCompare(b.app));
}

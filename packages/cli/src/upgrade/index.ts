import { existsSync, promises as fs } from 'node:fs';
import { consola } from 'consola';
import {
  containerConfigPath,
  containerConfigsDir,
  containerDir,
  containerEnvPath,
  monocerosHome as defaultMonocerosHome,
} from '../config/paths.js';
import { markUpgraded } from '../config/machine-state.js';
import { ensureEnvVars } from '../config/env-file.js';
import { parseConfig } from '../config/io.js';
import { solutionConfigToCreateOptions } from '../config/transform.js';
import {
  builtinLanguageVersion,
  compareRuntimeVersions,
  LANGUAGE_CATALOG,
  parseLanguageSpec,
} from '../create/catalog.js';
import { upgradeServices, type ServiceUpgrade } from './services.js';
import { isWorkspaceRunning, spawnDocker } from '../devcontainer/compose.js';
import { type DockerExec } from '../proxy/index.js';
import { pruneStaleImages } from './prune.js';
import {
  runApply,
  type RunApplyOptions,
  type RunApplyResult,
} from '../apply/index.js';

/**
 * `monoceros upgrade` — change the pinned runtime image version of a
 * container and re-apply. The image version is part of the container's
 * yml (ADR 0017); routine `apply` never bumps it, so this is the one
 * deliberate path that does.
 *
 *   monoceros upgrade <name>            → pin to the latest published version
 *   monoceros upgrade <name> <version>  → pin to an exact version
 *   monoceros upgrade --list            → list available versions, change nothing
 */

const RUNTIME_REPO = 'getmonoceros/monoceros-runtime';
const VERSION_RE = /^\d+\.\d+\.\d+$/;

export type VersionFetcher = () => Promise<string[]>;

interface UpgradeLogger {
  info: (msg: string) => void;
  success: (msg: string) => void;
  warn?: (msg: string) => void;
}

export interface UpgradeOptions {
  /** Container/config name. Required unless `list` is set. */
  name?: string;
  /** Exact version to pin. Omitted → resolve the latest published version. */
  version?: string;
  /** List available versions and exit without changing anything. */
  list?: boolean;
  /**
   * Services to reset to the current descriptor version, dropping the
   * builder's edits (#139). Per container only.
   */
  replace?: readonly string[];
  cliVersion: string;
  monocerosHome?: string;
  logger?: UpgradeLogger;
  /** Clock seam for the last-upgrade timestamp. */
  now?: Date;
  /** Test seam: resolve the set of available versions (sorted, latest last). */
  fetchVersions?: VersionFetcher;
  /** Test seam: the apply runner (defaults to the real `runApply`). */
  applyRunner?: (opts: RunApplyOptions) => Promise<RunApplyResult>;
  /** Test seam: docker exec used by the image prune. */
  dockerExec?: DockerExec;
}

/**
 * List the published runtime image versions from GHCR. The image is
 * public, so no credentials are needed — but the OCI registry still
 * requires a bearer token, which GHCR hands out anonymously. Filtered
 * to exact `major.minor.patch` tags and sorted ascending (latest last).
 */
export async function fetchRuntimeVersions(): Promise<string[]> {
  const tokenUrl = `https://ghcr.io/token?service=ghcr.io&scope=repository:${RUNTIME_REPO}:pull`;
  const tokenRes = await fetch(tokenUrl);
  if (!tokenRes.ok) {
    throw new Error(
      `Could not get a GHCR token (HTTP ${tokenRes.status}). Pass an explicit version to skip the lookup: \`monoceros upgrade <name> <version>\`.`,
    );
  }
  const { token } = (await tokenRes.json()) as { token?: string };
  if (!token) throw new Error('GHCR token response contained no token.');
  const tagsRes = await fetch(`https://ghcr.io/v2/${RUNTIME_REPO}/tags/list`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!tagsRes.ok) {
    throw new Error(
      `Could not list runtime versions (HTTP ${tagsRes.status}). Pass an explicit version: \`monoceros upgrade <name> <version>\`.`,
    );
  }
  const { tags } = (await tagsRes.json()) as { tags?: string[] };
  return (tags ?? [])
    .filter((t) => VERSION_RE.test(t))
    .sort(compareRuntimeVersions);
}

/**
 * Set `runtimeVersion` in a yml document, preserving everything else.
 * Replaces an existing line, inserts after `schemaVersion:` when
 * absent, or prepends as a last resort. Pure — no I/O.
 */
export function setRuntimeVersion(yml: string, version: string): string {
  if (/^runtimeVersion:.*$/m.test(yml)) {
    return yml.replace(/^runtimeVersion:.*$/m, `runtimeVersion: ${version}`);
  }
  if (/^schemaVersion:.*$/m.test(yml)) {
    return yml.replace(
      /^(schemaVersion:.*)$/m,
      `$1\nruntimeVersion: ${version}`,
    );
  }
  return `runtimeVersion: ${version}\n${yml}`;
}

export async function runUpgrade(opts: UpgradeOptions): Promise<number> {
  const home = opts.monocerosHome ?? defaultMonocerosHome();
  const logger = opts.logger ?? consola;
  const fetchVersions = opts.fetchVersions ?? fetchRuntimeVersions;

  if (opts.list) {
    const versions = await fetchVersions();
    if (versions.length === 0) {
      logger.info('No published runtime versions found.');
      return 0;
    }
    logger.info(
      `Available runtime versions (latest last):\n  ${versions.join('\n  ')}`,
    );
    return 0;
  }

  if (opts.version !== undefined) {
    if (!opts.name) {
      throw new Error(
        'A specific version can only be pinned for one container: `monoceros upgrade <name> <version>`.',
      );
    }
    if (!VERSION_RE.test(opts.version)) {
      throw new Error(
        `Invalid version ${JSON.stringify(opts.version)}. Expected an exact version like '1.1.0'.`,
      );
    }
  }

  if (opts.replace && opts.replace.length > 0 && !opts.name) {
    throw new Error(
      'Services can only be replaced in one container: `monoceros upgrade <name> --replace=<service>`.',
    );
  }

  if (opts.name && !existsSync(containerConfigPath(opts.name, home))) {
    throw new Error(
      `No such config: ${containerConfigPath(opts.name, home)}. Run \`monoceros init <template> ${opts.name}\` first.`,
    );
  }

  const apply = opts.applyRunner ?? runApply;
  const exec = opts.dockerExec ?? spawnDocker;
  const now = opts.now ?? new Date();

  // `upgrade <name>` targets that one container explicitly (the builder named
  // it, so applying/starting it is intended). Bare `upgrade` is global, but
  // must refresh ONLY currently-running containers — re-applying every config
  // would start stopped containers and materialize never-applied ones, which
  // is an unwanted side effect. Stopped / not-yet-built configs are skipped
  // with a hint. (Prune + the staleness timestamp stay global either way.)
  let targets: string[];
  const skipped: string[] = [];
  if (opts.name) {
    targets = [opts.name];
  } else {
    targets = [];
    for (const name of await listContainerNames(home)) {
      if (await isWorkspaceRunning(containerDir(name, home), exec)) {
        targets.push(name);
      } else {
        skipped.push(name);
      }
    }
  }

  // Prune stale images + stamp the run. Prune stays silent here (no logger) —
  // the upgrade summary reports the result instead, so it's always visible.
  const pruneAndStamp = async (): Promise<{
    removed: number;
    attempted: number;
  }> => {
    const result = await pruneStaleImages({
      home,
      currentContainerNames: new Set(await listContainerNames(home)),
      exec,
    });
    await markUpgraded(now.toISOString(), home, targets);
    return result;
  };

  if (targets.length === 0) {
    logger.info(
      opts.name
        ? 'Nothing to upgrade.'
        : skipped.length > 0
          ? `No running containers to refresh (${skipped.length} not running: ${skipped.join(', ')}). ` +
            'Start one, or refresh it with `monoceros upgrade <name>`.'
          : 'No running containers to refresh.',
    );
    await pruneAndStamp();
    return 0;
  }

  // The base version to pin: an explicit one (per-container only), else the
  // latest published. `setRuntimeVersion` only rewrites the yml when it
  // actually changes, so an already-latest base is left untouched ("only when
  // a newer version exists").
  let pinVersion = opts.version;
  if (pinVersion === undefined) {
    const versions = await fetchVersions();
    pinVersion = versions[versions.length - 1];
    if (!pinVersion) {
      throw new Error('Could not determine the latest runtime version.');
    }
    logger.info(`Latest published runtime version: ${pinVersion}`);
  }

  let worstExit = 0;
  let bumped = 0;
  let retagged = 0;
  let upgraded = 0;
  let leftAlone = 0;
  for (const name of targets) {
    const ymlPath = containerConfigPath(name, home);
    if (!existsSync(ymlPath)) continue; // removed mid-run — skip
    const raw = await fs.readFile(ymlPath, 'utf8');
    const withRuntime = setRuntimeVersion(raw, pinVersion);
    if (withRuntime !== raw) {
      bumped += 1;
      logger.info(`Pinned '${name}' to runtime ${pinVersion}.`);
      for (const line of noLongerBuiltin(name, raw, ymlPath, pinVersion)) {
        (logger.warn ?? logger.info)(line);
      }
    }
    // Services move with their descriptor (#139): a newer version is merged
    // into the entry, keeping the builder's own edits. An entry from before
    // versions gets the image retag it always had (ADR 0052).
    const services = upgradeServices(withRuntime, {
      replace: name === opts.name ? opts.replace : undefined,
    });
    const unknown = (name === opts.name ? (opts.replace ?? []) : []).filter(
      (svc) =>
        !services.results.some(
          (r) => r.service === svc && r.kind === 'replaced',
        ),
    );
    if (unknown.length > 0) {
      throw new Error(
        `Cannot replace ${unknown.join(', ')} in '${name}': no service of that name with a ref line.`,
      );
    }
    for (const result of services.results) {
      if (result.kind === 'retagged') retagged += 1;
      if (result.kind === 'upgraded' || result.kind === 'replaced') {
        upgraded += 1;
      }
      if (result.kind === 'conflict') leftAlone += 1;
      logServiceUpgrade(logger, name, result);
      if (
        (result.kind === 'upgraded' || result.kind === 'replaced') &&
        Object.keys(result.newEnv).length > 0
      ) {
        const seeded = await ensureEnvVars(
          containerEnvPath(name, home),
          name,
          result.newEnv,
        );
        if (seeded.added.length > 0) {
          logger.info(
            `Seeded ${seeded.added.join(', ')} into ${name}.env (dev-defaults of the new version).`,
          );
        }
      }
    }
    const updated = services.yml;
    if (updated !== raw) await fs.writeFile(ymlPath, updated);
    logger.info(`Refreshing '${name}' (rebuild — latest tools)…`);
    const result = await apply({
      name,
      cliVersion: opts.cliVersion,
      monocerosHome: home,
      rebuild: true,
    });
    if (result.containerExitCode !== 0) {
      worstExit = result.containerExitCode;
      logger.warn?.(
        `Upgrade of '${name}' failed (exit ${result.containerExitCode}).`,
      );
    }
  }

  // Prune stale images + stamp the run only when every target succeeded, so a
  // failed refresh keeps nudging instead of looking done. Then report what
  // happened — upgrade is otherwise silent about the prune and the timestamp.
  if (worstExit === 0) {
    const prune = await pruneAndStamp();
    logger.success(
      `Upgraded ${opts.name ? `'${opts.name}'` : `${targets.length} running container${targets.length === 1 ? '' : 's'}`}\n` +
        `  layers    rebuilt - latest pulled\n` +
        `  base      ${pinVersion} ${bumped > 0 ? `(${bumped} bumped)` : '(already latest)'}\n` +
        `  services  images re-pulled${formatServiceCounts(upgraded, leftAlone, retagged)}\n` +
        `  pruned    ${formatPruneLine(prune)}\n` +
        (skipped.length > 0
          ? `  skipped   ${skipped.length} not running (${skipped.join(', ')})\n`
          : '') +
        `  recorded  ${now.toISOString().slice(0, 16).replace('T', ' ')} UTC`,
    );
  }
  return worstExit;
}

/**
 * One line per language the yml pins to the version the old runtime shipped
 * and the new one does not (ADR 0077). `init` writes that version into every
 * yml, so the builder rarely chose it. The pin still holds: `apply` installs
 * the version as a feature, and this says so instead of leaving it unnoticed.
 */
function noLongerBuiltin(
  name: string,
  yml: string,
  ymlPath: string,
  to: string,
): string[] {
  const { languages, runtimeVersion: from } = solutionConfigToCreateOptions(
    parseConfig(yml, ymlPath).config,
  );
  if (!from) return [];
  return languages.flatMap((raw) => {
    const spec = parseLanguageSpec(raw);
    if (!spec?.version) return [];
    const now = builtinLanguageVersion(spec.name, to);
    if (
      now === undefined ||
      now === spec.version ||
      builtinLanguageVersion(spec.name, from) !== spec.version
    ) {
      return [];
    }
    const label = LANGUAGE_CATALOG[spec.name]!.displayName;
    return [
      `Runtime ${to} ships ${label} ${now}, but '${name}' pins ${raw}, so ${label} ${spec.version} is now installed as a feature. ` +
        `To use the one the runtime ships, run \`monoceros add-language ${name} ${spec.name}:${now}\`, then \`monoceros apply ${name}\`.`,
    ];
  });
}

/** `(2 upgraded, 1 left for you, 1 retagged)`, or nothing when all are zero. */
function formatServiceCounts(
  upgraded: number,
  leftAlone: number,
  retagged: number,
): string {
  const parts = [
    upgraded > 0 ? `${upgraded} upgraded` : '',
    leftAlone > 0 ? `${leftAlone} left for you` : '',
    retagged > 0 ? `${retagged} retagged` : '',
  ].filter(Boolean);
  return parts.length > 0 ? ` (${parts.join(', ')})` : '';
}

/** One service's outcome, in the words the builder acts on. */
function logServiceUpgrade(
  logger: UpgradeLogger,
  container: string,
  result: ServiceUpgrade,
): void {
  switch (result.kind) {
    case 'retagged':
      logger.info(
        `Retagged a service in '${container}': ${result.from} → ${result.to}.`,
      );
      return;
    case 'stamped':
      logger.info(
        `Recorded ${result.service} in '${container}' as ${result.id}@${result.version}.`,
      );
      return;
    case 'upgraded':
      logger.info(
        `Upgraded ${result.service} in '${container}': ${result.id} ${result.from} → ${result.to}.`,
      );
      return;
    case 'replaced':
      logger.info(
        `Replaced ${result.service} in '${container}' with ${result.id} version ${result.to}; your edits to it are gone.`,
      );
      return;
    case 'conflict': {
      const show = (v: unknown): string =>
        v === undefined ? '(none)' : JSON.stringify(v);
      const lines = result.conflicts.map(
        (c) =>
          `  ${c.path}: version ${result.from} ${show(c.base)}, yours ${show(c.ours)}, version ${result.to} ${show(c.theirs)}`,
      );
      (logger.warn ?? logger.info)(
        [
          `Left ${result.service} in '${container}' as it is: ${result.id} version ${result.to} changes what you changed.`,
          ...lines,
          `Merge it by hand, or take version ${result.to} and drop your edits: monoceros upgrade ${container} --replace=${result.service}`,
        ].join('\n'),
      );
      return;
    }
  }
}

/** Human-readable prune outcome for the upgrade summary. */
function formatPruneLine(prune: {
  removed: number;
  attempted: number;
}): string {
  const gone = prune.attempted - prune.removed;
  if (prune.attempted === 0) return 'nothing stale';
  if (prune.removed === 0) {
    return `0 removed (${gone} stale ${gone === 1 ? 'entry' : 'entries'} already gone)`;
  }
  const base = `${prune.removed} image${prune.removed === 1 ? '' : 's'} removed`;
  return gone > 0
    ? `${base}, ${gone} stale ${gone === 1 ? 'entry' : 'entries'} cleared`
    : base;
}

/** Container config names (`<name>.yml` → `<name>`) under the home. */
async function listContainerNames(home: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(containerConfigsDir(home));
    return entries
      .filter((e) => e.endsWith('.yml'))
      .map((e) => e.slice(0, -'.yml'.length));
  } catch {
    return [];
  }
}

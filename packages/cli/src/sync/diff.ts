import { deriveRepoName } from '../create/scaffold.js';
import type { SolutionConfig } from '../config/schema.js';

/**
 * The attribute-level diff that `monoceros sync` computes between a workbench's
 * own yml and a template it should be brought to.
 *
 * The rule, per attribute, is:
 *   - present in the template, absent locally        -> an addition
 *   - present on both sides and equal                -> nothing
 *   - present on both sides and different            -> a conflict
 *   - present locally, absent from the template      -> left untouched
 *
 * So the template never removes a local addition, and a difference is never
 * resolved silently: the caller decides each conflict.
 *
 * The comparison is semantic, not textual. The two ymls are parsed into their
 * validated config and compared field by field, which is why it is stable
 * against formatting, ordering and comments.
 *
 * Granularity. `options` (features, mcp servers), `env` (services), a
 * language's options, `git.user` and `resources` are compared down to the
 * single key, because that is where a builder's own setting lives (a changed
 * permission mode, one edited env var). A list with no natural key
 * (`aptPackages`, `routing.ports`, `installUrls`) is a set union: a member the
 * template carries and the yml lacks is added, the rest stay. A richer value
 * with no key to merge on (a service's `volumes`, a `healthcheck`) is compared
 * as one block: different means one conflict for the whole field, not a merge.
 */

/** A value the template brings that the local yml does not have yet. */
export interface SyncAddition {
  /** JS path into the config, e.g. `['features', 2, 'options', 'mode']`. */
  path: (string | number)[];
  /** Human-readable location, for the summary line. */
  label: string;
  /** The value to write. */
  value: unknown;
  /**
   * Which kind of addition, so the AST layer knows how to apply it:
   *   - 'feature' | 'service' | 'mcpServer' | 'repo' | 'language': a whole new
   *     identity-array entry, applied through the matching `add*ToDoc` helper.
   *   - 'aptPackage' | 'port' | 'installUrl': a new set member.
   *   - 'attr': a new attribute or top-level field, applied with `setIn`.
   */
  kind:
    | 'feature'
    | 'service'
    | 'mcpServer'
    | 'repo'
    | 'language'
    | 'aptPackage'
    | 'port'
    | 'installUrl'
    | 'attr';
}

/** A field that both sides set, to different values. The caller resolves it. */
export interface SyncConflict {
  /** JS path into the config, e.g. `['services', 0, 'env', 'POSTGRES_DB']`. */
  path: (string | number)[];
  /** Human-readable location, for the prompt. */
  label: string;
  /** The local value. */
  mine: unknown;
  /** The template's value. */
  theirs: unknown;
}

export interface SyncDiff {
  additions: SyncAddition[];
  conflicts: SyncConflict[];
}

/** A plain object (a yaml map), as opposed to an array or a scalar. */
function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((x, i) => deepEqual(x, b[i]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const ak = Object.keys(a);
    const bk = Object.keys(b);
    if (ak.length !== bk.length) return false;
    return ak.every((k) => k in b && deepEqual(a[k], b[k]));
  }
  return false;
}

/**
 * Diff the fields of two maps that are already known to be the same entry
 * (same feature ref, same service name, …), recursing into nested maps so the
 * comparison reaches single keys. `skip` names identity/bookkeeping fields that
 * must not be reported (an entry's own id, which matched it in the first place).
 */
function diffFields(
  path: (string | number)[],
  mine: Record<string, unknown>,
  theirs: Record<string, unknown>,
  out: SyncDiff,
  skip: ReadonlySet<string> = new Set(),
  labelPath: string[] = path.map(String),
): void {
  for (const [key, theirValue] of Object.entries(theirs)) {
    if (skip.has(key)) continue;
    if (theirValue === undefined) continue;
    const here = [...path, key];
    const hereLabel = [...labelPath, key];
    const label = hereLabel.join('.');
    if (!(key in mine) || mine[key] === undefined) {
      out.additions.push({
        path: here,
        label,
        value: theirValue,
        kind: 'attr',
      });
      continue;
    }
    const mineValue = mine[key];
    if (isPlainObject(mineValue) && isPlainObject(theirValue)) {
      diffFields(here, mineValue, theirValue, out, new Set(), hereLabel);
      continue;
    }
    if (!deepEqual(mineValue, theirValue)) {
      out.conflicts.push({
        path: here,
        label,
        mine: mineValue,
        theirs: theirValue,
      });
    }
  }
}

/** A repo URL as two spellings of it compare: without `.git` or a slash at the end. */
function repoUrl(entry: Record<string, unknown>): string {
  return String(entry['url'])
    .replace(/\/+$/, '')
    .replace(/\.git$/, '');
}

/** The folder a repo is cloned into; without a `path:` the URL names it. */
function repoPath(entry: Record<string, unknown>): string {
  return typeof entry['path'] === 'string'
    ? entry['path']
    : deriveRepoName(repoUrl(entry));
}

/**
 * Where the yml has the template's repo: under the same path, or, when the
 * template asks for no path, wherever the builder cloned it.
 */
function findRepo(
  mine: readonly Record<string, unknown>[],
  theirs: Record<string, unknown>,
): number {
  const byPath = mine.findIndex((e) => repoPath(e) === repoPath(theirs));
  if (byPath !== -1 || theirs['path'] !== undefined) return byPath;
  return mine.findIndex((e) => repoUrl(e) === repoUrl(theirs));
}

/** The config arrays matched by a natural identity key. */
const IDENTITY_ARRAYS = [
  { section: 'features', id: 'ref', kind: 'feature' as const },
  { section: 'services', id: 'name', kind: 'service' as const },
  { section: 'mcpServers', id: 'name', kind: 'mcpServer' as const },
  { section: 'repos', id: 'path', kind: 'repo' as const },
];

/**
 * The short, readable name of an entry, for the conflict prompt and the summary:
 * a feature's last ref segment without its tag (`.../claude-code:1` ->
 * `claude-code`), any other entry's identity value as it stands.
 */
function readableId(kind: string, key: string): string {
  if (kind !== 'feature') return key;
  const segment = key
    .replace(/:[^/:]+$/, '')
    .split('/')
    .pop();
  return segment && segment.length > 0 ? segment : key;
}

function asArray(v: unknown): Record<string, unknown>[] {
  return Array.isArray(v) ? (v as Record<string, unknown>[]) : [];
}

/** Normalize a `languages:` entry (string or single-key map) to name + options. */
function languageMap(
  langs: SolutionConfig['languages'] | undefined,
): Map<string, Record<string, unknown>> {
  const map = new Map<string, Record<string, unknown>>();
  for (const entry of langs ?? []) {
    if (typeof entry === 'string') {
      const [name] = entry.split(':');
      const opts: Record<string, unknown> = {};
      const version = entry.includes(':') ? entry.split(':')[1] : undefined;
      if (version !== undefined) opts['version'] = version;
      map.set(name!, opts);
    } else {
      const [name] = Object.keys(entry);
      map.set(name!, { ...(entry[name!] as Record<string, unknown>) });
    }
  }
  return map;
}

/** The original `languages:` entry (string or single-key map) for a name. */
function originalLanguage(
  langs: SolutionConfig['languages'] | undefined,
  name: string,
): unknown {
  for (const entry of langs ?? []) {
    if (typeof entry === 'string') {
      if (entry.split(':')[0] === name) return entry;
    } else if (Object.keys(entry)[0] === name) {
      return entry;
    }
  }
  return name;
}

/** Normalize a `routing.ports` entry (number or `{ port }`) to a number. */
function portNumbers(ports: unknown): number[] {
  if (!Array.isArray(ports)) return [];
  return ports.map((p) =>
    typeof p === 'number' ? p : (p as { port: number }).port,
  );
}

/**
 * Compute the attribute-level diff that brings `mine` to `theirs`. Pure: it
 * reads the two configs and returns the plan; it does not touch the yml. The
 * container name and schema version are never compared (name is the workbench's
 * own, schema version is bookkeeping).
 */
export function diffConfigs(
  mine: SolutionConfig,
  theirs: SolutionConfig,
): SyncDiff {
  const out: SyncDiff = { additions: [], conflicts: [] };

  // Top-level scalar: runtime version.
  if (theirs.runtimeVersion !== undefined) {
    if (mine.runtimeVersion === undefined) {
      out.additions.push({
        path: ['runtimeVersion'],
        label: 'runtimeVersion',
        value: theirs.runtimeVersion,
        kind: 'attr',
      });
    } else if (mine.runtimeVersion !== theirs.runtimeVersion) {
      out.conflicts.push({
        path: ['runtimeVersion'],
        label: 'runtimeVersion',
        mine: mine.runtimeVersion,
        theirs: theirs.runtimeVersion,
      });
    }
  }

  // Top-level maps: resources, git.
  for (const section of ['resources', 'git'] as const) {
    const theirObj = theirs[section];
    if (!isPlainObject(theirObj)) continue;
    const myObj = mine[section];
    if (!isPlainObject(myObj)) {
      out.additions.push({
        path: [section],
        label: section,
        value: theirObj,
        kind: 'attr',
      });
      continue;
    }
    diffFields([section], myObj, theirObj, out);
  }

  // Identity arrays: features, services, mcpServers, repos.
  for (const { section, id, kind } of IDENTITY_ARRAYS) {
    const mineArr = asArray(mine[section as keyof SolutionConfig]);
    const theirArr = asArray(theirs[section as keyof SolutionConfig]);
    for (const theirEntry of theirArr) {
      const key = kind === 'repo' ? repoPath(theirEntry) : theirEntry[id];
      const name = readableId(kind, String(key));
      const mineIdx =
        kind === 'repo'
          ? findRepo(mineArr, theirEntry)
          : mineArr.findIndex((e) => e[id] === key);
      if (mineIdx === -1) {
        out.additions.push({
          path: [section],
          label: `${section}: ${name}`,
          value: theirEntry,
          kind,
        });
        continue;
      }
      const skip = new Set<string>([id]);
      if (
        kind === 'repo' &&
        repoUrl(mineArr[mineIdx]!) === repoUrl(theirEntry)
      ) {
        skip.add('url');
      }
      diffFields([section, mineIdx], mineArr[mineIdx]!, theirEntry, out, skip, [
        section,
        name,
      ]);
    }
  }

  // Languages: a single-key-map / string union, matched by name.
  {
    const mineLangs = languageMap(mine.languages);
    const theirLangs = languageMap(theirs.languages);
    let idx = 0;
    const order = [...mineLangs.keys()];
    for (const [name, theirOpts] of theirLangs) {
      const myOpts = mineLangs.get(name);
      if (myOpts === undefined) {
        out.additions.push({
          path: ['languages'],
          label: `languages: ${name}`,
          value: originalLanguage(theirs.languages, name),
          kind: 'language',
        });
        continue;
      }
      idx = order.indexOf(name);
      diffFields(['languages', idx, name], myOpts, theirOpts, out, new Set(), [
        'languages',
        name,
      ]);
    }
  }

  // Set lists: aptPackages, installUrls, routing.ports.
  for (const section of ['aptPackages', 'installUrls'] as const) {
    const mineList = Array.isArray(mine[section])
      ? (mine[section] as string[])
      : [];
    const theirList = Array.isArray(theirs[section])
      ? (theirs[section] as string[])
      : [];
    for (const item of theirList) {
      if (!mineList.includes(item)) {
        out.additions.push({
          path: [section],
          label: `${section}: ${item}`,
          value: item,
          kind: section === 'aptPackages' ? 'aptPackage' : 'installUrl',
        });
      }
    }
  }
  {
    const minePorts = portNumbers(mine.routing?.ports);
    const theirPorts = portNumbers(theirs.routing?.ports);
    for (const port of theirPorts) {
      if (!minePorts.includes(port)) {
        out.additions.push({
          path: ['routing', 'ports'],
          label: `routing.ports: ${port}`,
          value: port,
          kind: 'port',
        });
      }
    }
  }

  return out;
}

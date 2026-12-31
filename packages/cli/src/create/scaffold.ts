import { existsSync, promises as fs } from 'node:fs';
import path from 'node:path';
import { componentsRootDir, workbenchCheckoutRoot } from '../config/paths.js';
import { RESERVED_PORTS_SYSCTL } from '../config/managed-apps.js';
import { matchMonocerosFeature } from '../util/ref.js';
import { FEATURE_BRIEFING_DIR } from '../features/briefing.js';
import { loadDescriptorCatalogSync } from '../catalog/load-sync.js';
import { descriptorToFeatureManifest } from '../catalog/generate-manifest.js';
import {
  WORKSPACE_FOLDER_TOKEN,
  type Descriptor,
  type WorkspaceEnvBlock,
} from '../catalog/descriptor.js';
import { writeClaudePermissionMode } from './claude-settings.js';
import { writeCopilotSettings } from './copilot-settings.js';
import { notesDirInContainer } from './feature-notes.js';
import { refreshLogInContainer } from './refresh-log.js';
import { keptToolsShell, refreshedCommandsCase } from './kept-tools.js';
import { writeMcpRegistrations } from './mcp-registration.js';
import { isWsl, windowsSshPort } from '../devcontainer/ssh-attach.js';
import {
  validateOpencodeOptions,
  writeOpencodeConfig,
} from './opencode-config.js';
import { validateAgentRoles, writeAgentRoles } from './agent-roles.js';
import { writeDiscovery } from './discovery-atlassian.js';
import { writeFeatureSkillsCleanup } from './feature-skills.js';
import {
  BUILTIN_LANGUAGES,
  builtinLanguageVersion,
  curatedServiceTools,
  LANGUAGE_CATALOG,
  serviceEntryFor,
  knownLanguages,
  parseLanguageSpec,
  compareRuntimeVersions,
  resolveRuntimeImage,
  runtimeSupportsEntrypointSshd,
  runtimeSupportsHostKeyPinning,
  runtimeSupportsSshAttach,
  serviceClientAptPackages,
  serviceClientNpmPackages,
  serviceConnectionEnv,
  serviceDefersStart,
  DEFERRED_SERVICE_PROFILE,
} from './catalog.js';
import type {
  CreateOptions,
  RepoEntry,
  ResolvedService,
  ResourceLimits,
} from './types.js';

// Debian/Ubuntu apt package name rules: start with alphanumeric, then
// alphanumerics + `.+-` are allowed. We intentionally don't allow shell
// metacharacters (`;`, `&`, `|`, `$`, `(`, …) so a typo can't smuggle
// arbitrary shell into the apt-packages feature config.
const APT_PACKAGE_NAME_RE = /^[a-z0-9][a-z0-9.+-]*$/;

// Devcontainer feature refs are OCI-style:
//   <registry>/<namespace>/<feature>:<tag>
// e.g. ghcr.io/devcontainers/features/python:1
//      ghcr.io/getmonoceros/monoceros-features/claude-code:1
const FEATURE_REF_RE = /^[a-z0-9.-]+(\/[a-z0-9._-]+)+:[a-z0-9._-]+$/;

// Install URLs must be https:// (no plain http, no other schemes) and
// contain only URL-safe characters. We deliberately reject shell
// metacharacters even inside a query string — the URL is embedded into
// a generated bash script, and a stray `$` or backtick would be a
// shell-injection vector.
const INSTALL_URL_RE = /^https:\/\/[A-Za-z0-9.\-_~/:?#[\]@!&'()*+,;=%]+$/;

// Git URLs: covers HTTPS, SSH (`git@host:path/repo.git`), and
// `ssh://`/`git://` schemes. Permissive but no shell metacharacters.
const REPO_URL_RE = /^[A-Za-z0-9@:/+_~.#=&?-]+$/;

// Repo destination = path under `projects/`. Allows nested subfolders
// (`apps/web`) via `/`; segments use `[A-Za-z0-9._-]` (same charset as
// a leaf folder name). `.` / `..` segments are rejected separately
// because the regex alone allows pure-dot segments.
const REPO_PATH_RE = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/;

// Default restart policy for the whole dev-container group (workspace +
// services). `unless-stopped` brings back exactly what was running when
// Docker (Desktop / daemon / host) restarted, while a deliberate `monoceros
// stop` - a real `docker/compose stop` that sets Docker's manual-stop bit -
// keeps the group down. Same value the proxy singleton uses
// (`PROXY_RESTART_POLICY`), so the entire stack recovers uniformly. A
// per-service `restart:` in the yml overrides this default. See ADR 0026.
const GROUP_RESTART_POLICY = 'unless-stopped';

/**
 * Derive a repo name from its URL.
 *
 *   `git@github.com:foo/bar.git`     → `bar`
 *   `https://github.com/foo/bar.git` → `bar`
 *   `https://github.com/foo/bar`     → `bar`
 *   `ssh://git@host:22/foo/bar.git`  → `bar`
 */
export function deriveRepoName(url: string): string {
  const lastSep = Math.max(url.lastIndexOf('/'), url.lastIndexOf(':'));
  const tail = url.slice(lastSep + 1);
  return tail.replace(/\.git$/, '');
}

/**
 * Strip any embedded userinfo (`user@` / `user:pass@`) from an HTTPS
 * clone URL. Bitbucket's copy-paste clone URLs embed the account name
 * (`https://alice@bitbucket.org/…`); git then looks up a credential for
 * THAT username and ignores our host-keyed git-credentials entry, which
 * carries the provider's token-auth username (ADR 0031). Cloning against
 * the userinfo-free URL lets the credential helper match on host and
 * supply the right token. Non-HTTPS / unparseable URLs pass through
 * untouched (we only clone HTTPS).
 */
export function cloneUrl(url: string): string {
  try {
    const u = new URL(url);
    if (u.username || u.password) {
      u.username = '';
      u.password = '';
      return u.toString();
    }
    return url;
  } catch {
    return url;
  }
}

export function validateOptions(opts: CreateOptions): void {
  // A role's model and effort land verbatim in an agent definition, and
  // nothing between here and the running agent looks at them again. A typo
  // therefore surfaces mid-chain, on the user's clock and bill.
  validateAgentRoles(opts);
  validateOpencodeOptions(opts.features);
  if (!opts.name || !/^[a-zA-Z0-9._-]+$/.test(opts.name)) {
    throw new Error(
      `Invalid solution name: ${JSON.stringify(opts.name)}. Use letters, digits, '.', '_' or '-'.`,
    );
  }
  for (const langSpec of opts.languages) {
    const parsed = parseLanguageSpec(langSpec);
    if (!parsed) {
      throw new Error(
        `Invalid language spec: ${JSON.stringify(langSpec)}. Expected '<name>' or '<name>:<version>'.`,
      );
    }
    if (!BUILTIN_LANGUAGES.has(parsed.name) && !LANGUAGE_CATALOG[parsed.name]) {
      throw new Error(
        `Unknown language: ${parsed.name}. Known: ${knownLanguages().join(', ')}.`,
      );
    }
  }
  // Services arrive here already resolved (curated strings expanded
  // against the catalog, objects taken as-is — see resolveService).
  // What's left to enforce are the cross-service invariants the schema
  // can't see: each name is unique and none collides with the reserved
  // `workspace` compose service.
  const seenServiceNames = new Set<string>();
  for (const svc of opts.services) {
    if (!svc.image) {
      throw new Error(
        `Service ${JSON.stringify(svc.name)} has no image. Every service needs an 'image:'.`,
      );
    }
    if (svc.name === 'workspace') {
      throw new Error(
        `Invalid service name 'workspace': it collides with the reserved devcontainer workspace service. Pick another name.`,
      );
    }
    if (seenServiceNames.has(svc.name)) {
      throw new Error(
        `Duplicate service name: ${JSON.stringify(svc.name)}. Each services[] entry must have a unique name.`,
      );
    }
    seenServiceNames.add(svc.name);
  }
  for (const pkg of opts.aptPackages ?? []) {
    if (!APT_PACKAGE_NAME_RE.test(pkg)) {
      throw new Error(
        `Invalid apt package name: ${JSON.stringify(pkg)}. Expected lowercase alphanumeric plus '.+-'.`,
      );
    }
  }
  for (const ref of Object.keys(opts.features ?? {})) {
    if (!FEATURE_REF_RE.test(ref)) {
      throw new Error(
        `Invalid devcontainer feature ref: ${JSON.stringify(ref)}. Expected OCI-image-style ref like 'ghcr.io/devcontainers/features/<name>:<tag>'.`,
      );
    }
  }
  for (const url of opts.installUrls ?? []) {
    if (!INSTALL_URL_RE.test(url)) {
      throw new Error(
        `Invalid install URL: ${JSON.stringify(url)}. Must start with 'https://' and contain only URL-safe characters (no shell metacharacters).`,
      );
    }
  }
  const seenRepoPaths = new Set<string>();
  for (const repo of opts.repos ?? []) {
    if (!REPO_URL_RE.test(repo.url)) {
      throw new Error(
        `Invalid repo URL: ${JSON.stringify(repo.url)}. Use HTTPS or SSH/git@ form; no shell metacharacters.`,
      );
    }
    if (!REPO_PATH_RE.test(repo.path)) {
      throw new Error(
        `Invalid repo path: ${JSON.stringify(repo.path)}. Use letters/digits/'._-', forward slashes for nested folders, no leading or trailing slash.`,
      );
    }
    if (repo.path.split('/').some((seg) => seg === '..' || seg === '.')) {
      throw new Error(
        `Invalid repo path: ${JSON.stringify(repo.path)}. Path segments cannot be "." or "..".`,
      );
    }
    if (seenRepoPaths.has(repo.path)) {
      throw new Error(
        `Duplicate repo path: ${JSON.stringify(repo.path)}. Each projects/<path> folder must be unique — pass --path to disambiguate.`,
      );
    }
    seenRepoPaths.add(repo.path);
  }
}

// Normalize: dedupe + sort services for deterministic compose/devcontainer
// output.
export function normalizeOptions(opts: CreateOptions): CreateOptions {
  const languages = [...new Set(opts.languages)].sort();
  // Dedupe services by name (last write wins) and sort by name so the
  // generated compose/devcontainer output is deterministic regardless
  // of yml order.
  const serviceByName = new Map<string, (typeof opts.services)[number]>();
  for (const svc of opts.services) {
    serviceByName.set(svc.name, svc);
  }
  const services = [...serviceByName.values()].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const aptPackages = [...new Set(opts.aptPackages ?? [])].sort();
  // Sort feature refs alphabetically so devcontainer.json + stack.json
  // output is deterministic regardless of insertion order.
  const features = opts.features
    ? Object.fromEntries(
        Object.entries(opts.features).sort(([a], [b]) => a.localeCompare(b)),
      )
    : undefined;
  // Install URLs preserve insertion order (installs may depend on each
  // other), but we deduplicate to keep stack.json stable across re-adds.
  const installUrls = opts.installUrls
    ? [...new Set(opts.installUrls)]
    : undefined;
  // Repos: preserve insertion order, dedupe by (url, name, branch)
  // signature — same triple twice is a no-op, different triples
  // coexist. (Same name with different URL is a validation error
  // in validateOptions, not silently merged here.)
  const repos = opts.repos
    ? Array.from(
        new Map(opts.repos.map((r) => [`${r.url}${r.path}`, r])).values(),
      )
    : undefined;
  // Ports: preserve insertion order — the first entry doubles as the
  // default route under `<name>.localhost`, so reordering would
  // silently change which app the bare hostname points at. Dedupe to
  // keep the dynamic config and `forwardPorts` deterministic.
  const ports = opts.ports ? [...new Set(opts.ports)] : undefined;
  return {
    name: opts.name,
    ...(opts.runtimeVersion !== undefined
      ? { runtimeVersion: opts.runtimeVersion }
      : {}),
    languages,
    ...(opts.languageOptions && Object.keys(opts.languageOptions).length > 0
      ? { languageOptions: opts.languageOptions }
      : {}),
    services,
    ...(opts.resources ? { resources: opts.resources } : {}),
    ...(aptPackages.length > 0 ? { aptPackages } : {}),
    ...(features && Object.keys(features).length > 0 ? { features } : {}),
    ...(installUrls && installUrls.length > 0 ? { installUrls } : {}),
    ...(repos && repos.length > 0 ? { repos } : {}),
    ...(ports && ports.length > 0 ? { ports } : {}),
    ...(opts.vscodeAutoForward !== undefined
      ? { vscodeAutoForward: opts.vscodeAutoForward }
      : {}),
    ...(opts.pluginMarketplaceUrls && opts.pluginMarketplaceUrls.length > 0
      ? { pluginMarketplaceUrls: [...new Set(opts.pluginMarketplaceUrls)] }
      : {}),
    ...(opts.agentRoles ? { agentRoles: opts.agentRoles } : {}),
  };
}

export function needsCompose(opts: CreateOptions): boolean {
  return opts.services.length > 0;
}

interface DevcontainerImageMode {
  name: string;
  image: string;
  remoteUser: string;
  // Scaffold-level mounts: only the SSH-agent forward for git auth when
  // the yml lists repos. Tool-specific mounts (e.g. ~/.claude for the
  // claude-code feature) come from the feature's own manifest, not from
  // here.
  mounts?: string[];
  // Bind mount that puts the host's container folder onto a known
  // path inside the container. Pairs with `workspaceFolder` below.
  // Always emitted; the host-side source uses devcontainer-cli's
  // `${localWorkspaceFolder}` variable so the tooling expands it.
  workspaceMount?: string;
  // Where the workspace lives inside the container. VS Code's Dev
  // Containers extension uses this to translate host-side paths
  // (from .code-workspace files, "Open Folder in Container", …) to
  // their container counterpart. Without it, VS Code passes the raw
  // host path through and aborts because that path doesn't exist
  // inside the container.
  workspaceFolder?: string;
  // Required so the runtime image's entrypoint can install iptables
  // rules if MONOCEROS_EGRESS=enforce is set. Default mode is `off`
  // (see ADR 0002) so the cap is harmless when unused.
  runArgs: string[];
  forwardPorts: number[];
  postCreateCommand: string;
  // Brings sshd up on every container start for the IDE attach point
  // (ADR 0022). Runs an image-baked script via sudo; a lifecycle hook,
  // not the entrypoint, because devcontainer-cli overrides the entrypoint
  // in image mode. Only present when the pinned runtime ships sshd.
  postStartCommand?: string;
  // When false, devcontainer-cli runs the image's own ENTRYPOINT + CMD as
  // PID 1 instead of replacing them with its keep-alive. Set false on a
  // runtime whose entrypoint brings up sshd (issue #20) so that entrypoint
  // actually runs on every container start - that is what lets sshd recover
  // after a plain `docker restart` / Docker Desktop restart / host reboot
  // (which restart PID 1 but never re-run the postStartCommand). Omitted
  // (devcontainer default) on older runtimes, which lack the entrypoint
  // bring-up and a baked keep-alive CMD. Image mode only: in compose mode the
  // image entrypoint already runs as PID 1.
  overrideCommand?: boolean;
  features?: Record<string, Record<string, unknown>>;
  // Env vars injected into the workspace container at start time
  // (inherited by postCreateCommand). Used by add-repo to wire the
  // forwarded SSH-agent socket and a permissive SSH host-key policy.
  containerEnv?: Record<string, string>;
  // VS Code-specific overrides written into the materialized
  // devcontainer.json. Today only carries `remote.autoForwardPorts`
  // (toggled by `ide.vscodeAutoForward` from the yml). Future
  // feature/yml fields can extend the shape additively.
  customizations?: DevcontainerCustomizations;
}

interface DevcontainerComposeMode {
  name: string;
  dockerComposeFile: string;
  service: string;
  // Without runServices, `devcontainer up` only brings up the named service.
  // Listing the auxiliary services here ensures postgres/redis/… come up
  // alongside the workspace container.
  runServices?: string[];
  workspaceFolder: string;
  remoteUser: string;
  forwardPorts: number[];
  postCreateCommand: string;
  // See DevcontainerImageMode.postStartCommand (ADR 0022).
  postStartCommand?: string;
  features?: Record<string, Record<string, unknown>>;
  customizations?: DevcontainerCustomizations;
}

interface DevcontainerCustomizations {
  vscode?: {
    settings?: Record<string, unknown>;
    extensions?: string[];
  };
}

/**
 * The host docker daemon's mode — passed in by `apply` after a
 * `docker info` probe. Drives whether we emit `idmap` on bind
 * mounts. See `devcontainer/docker-mode.ts` for the rationale.
 */
export type DockerMode = 'rootful' | 'rootless';

// Repo auth note: Monoceros supports HTTPS-only repo URLs (see ADR
// 0006). The host's git credential helper provides the username/token
// per host (osxkeychain on macOS, libsecret on Linux, wincred on
// Windows, plus `gh auth setup-git` for GitHub specifically), the
// apply pipeline writes them to <container-dir>/.monoceros/git-
// credentials, and post-create.sh wires `git config --global
// credential.helper "store --file=…"` so the container reads from
// the same file. SSH-agent forwarding, multi-key wiring, host-OS
// platform-specific socket paths — all that complexity stays out.

export type DevcontainerJson = DevcontainerImageMode | DevcontainerComposeMode;

/**
 * Per-feature plan for the container build.
 *
 *  - `devcontainerKey` — the key used in `devcontainer.json → features`.
 *  - `localSourceDir` / `localName` — set when the workbench has the
 *    feature on disk. `writeScaffold` copies the directory into
 *    `<container>/.devcontainer/features/<name>/` and uses the
 *    relative path `./features/<name>` in devcontainer.json.
 *    (devcontainer-cli accepts relative paths from `.devcontainer/`
 *    but rejects absolute filesystem paths to local features.)
 */
interface ResolvedFeature {
  devcontainerKey: string;
  options: Record<string, unknown>;
  localSourceDir?: string;
  localName?: string;
  /**
   * For a local-source feature: the devcontainer-feature.json content
   * generated from the descriptor (ADR 0020), written into
   * `<container>/.devcontainer/features/<name>/` alongside the copied
   * install.sh. There is no hand-written manifest on disk to copy.
   */
  generatedManifest?: Record<string, unknown>;
  /**
   * Subdirectories of `/home/node/` that this feature wants to
   * persist across container rebuilds. Each entry is bind-mounted
   * from `<container-dir>/home/<path>` into `/home/node/<path>` and
   * pre-created as an empty directory on the host. Read from the
   * feature manifest's `x-monoceros.persistentHomePaths` array.
   */
  persistentHomePaths: string[];
  /**
   * Like `persistentHomePaths`, but for individual **files** rather
   * than directories. Necessary for tools that keep state in a
   * dotfile next to (not inside) their config directory — e.g.
   * Claude Code's `~/.claude.json` lives alongside `~/.claude/`.
   *
   * Each entry can be a bare path string (file pre-created empty)
   * or `{ path, initialContent }` so a feature author can seed
   * valid initial content. The latter is needed for tools that
   * refuse to parse an empty file: Claude Code, for instance, errors
   * on an empty `.claude.json` and demands at least `{}`. Read from
   * the feature manifest's `x-monoceros.persistentHomeFiles` array.
   */
  persistentHomeFiles: PersistentHomeFile[];
  /**
   * Workspace runtime-env blocks from the feature's descriptor
   * (`feature.workspaceEnv`). Rendered against `options` and injected into
   * the workspace container's env (compose `environment:` / image
   * `containerEnv`) by `featureWorkspaceEnv`. Empty for non-Monoceros and
   * non-feature entries.
   */
  workspaceEnv: WorkspaceEnvBlock[];
}

interface PersistentHomeFile {
  path: string;
  initialContent: string;
}

/**
 * Persistent-home entries every container gets, independent of any
 * feature. Shell history is base container state, not a feature
 * concern: `monoceros shell` lands you in an interactive bash whose
 * `~/.bash_history` lives in the container's writable layer, so
 * `apply` (which force-removes and recreates the container) wipes it.
 * We persist it through the same per-feature bind mechanism (ADR 0020),
 * just always-on. Seeded empty; bash overwrites it wholesale on shell
 * exit, exactly as it does on the host.
 */
const BASE_PERSISTENT_HOME_FILES: readonly PersistentHomeFile[] = [
  { path: '.bash_history', initialContent: '' },
];

/**
 * All `/home/node/` subpaths to bind so they survive `apply`: base
 * container state (shell history) plus every resolved feature's
 * declared dirs and files. Feeds the bind-mount emitters in both image
 * mode (devcontainer.json `mounts`) and compose mode (`volumes:`).
 */
function persistentHomeSubpaths(
  resolvedFeatures: readonly ResolvedFeature[],
  languages: readonly string[] = [],
): string[] {
  const subs = BASE_PERSISTENT_HOME_FILES.map((entry) => entry.path);
  for (const f of resolvedFeatures) {
    subs.push(
      ...f.persistentHomePaths,
      ...f.persistentHomeFiles.map((entry) => entry.path),
    );
  }
  subs.push(...languagePersistentHomePaths(languages));
  return subs;
}

/**
 * Each present language's own persistent home dirs — what the PROJECT installs
 * into the toolchain (Go's `GOBIN`). Read straight off the language specs, not
 * off `resolveFeatures`: a builtin language at its base-image version installs
 * no feature and is skipped there, but its caches are just as real.
 */
function languagePersistentHomePaths(languages: readonly string[]): string[] {
  const out: string[] = [];
  for (const spec of languages) {
    const parsed = parseLanguageSpec(spec);
    const entry = parsed ? LANGUAGE_CATALOG[parsed.name] : undefined;
    if (entry?.persistentHomePaths) out.push(...entry.persistentHomePaths);
  }
  return [...new Set(out)];
}

/**
 * Literal workspace env contributed by the present languages, pointing a
 * toolchain at its persisted/shared directories (Go's `GOMODCACHE`, `GOBIN`).
 * Same "read the specs, not the resolved features" reasoning as above.
 */
export function languageWorkspaceEnv(
  languages: readonly string[],
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const spec of languages) {
    const parsed = parseLanguageSpec(spec);
    const entry = parsed ? LANGUAGE_CATALOG[parsed.name] : undefined;
    if (entry?.workspaceEnv) Object.assign(env, entry.workspaceEnv);
  }
  return env;
}

/**
 * Machine-wide cache volumes for the present languages: a compiler's
 * content-addressed caches, downloaded and compiled once per machine instead of
 * once per workbench, and unaffected by `apply` recreating the container.
 *
 * Shared is safe here and only here: these caches are keyed by content, built
 * for concurrent use by parallel builds, and identical across containers by
 * construction. Anything a project's version pin can differ on (installed tool
 * binaries) stays per container via `persistentHomePaths`. A cache the tool
 * locks between processes that must reach each other (Gradle) gets a volume
 * per workbench instead (`containerCachePaths`, #132): it survives `apply`
 * all the same, and `monoceros remove` deletes it.
 *
 * Gated per language on the runtime that pre-creates its targets node-owned
 * (`cacheMinRuntime`): a fresh named volume inherits the mountpoint's
 * ownership from the image, and a root-owned cache dir is unwritable for the
 * `node` user - the same trap the IDE-state volumes had (ADR 0015).
 */
export function languageCacheVolumes(
  name: string,
  languages: readonly string[],
  version?: string,
): IdeStateVolume[] {
  if (!version) return [];
  const out: IdeStateVolume[] = [];
  const seen = new Set<string>();
  for (const spec of languages) {
    const parsed = parseLanguageSpec(spec);
    const entry = parsed ? LANGUAGE_CATALOG[parsed.name] : undefined;
    const minRuntime = entry?.cacheMinRuntime;
    if (!minRuntime || compareRuntimeVersions(version, minRuntime) < 0) {
      continue;
    }
    const cache = (target: string) =>
      `${parsed!.name}-${path.basename(target).replace(/^\./, '')}`;
    for (const target of entry?.sharedCachePaths ?? []) {
      if (seen.has(target)) continue;
      seen.add(target);
      out.push({
        // Machine-wide, so the name carries the language and the cache, never
        // the container name. `monoceros remove` skips shared volumes.
        volume: `monoceros-cache-${cache(target)}`,
        target,
        minRuntime,
        shared: true,
      });
    }
    for (const target of entry?.containerCachePaths ?? []) {
      if (seen.has(target)) continue;
      seen.add(target);
      out.push({
        volume: `${containerCacheVolumePrefix(name)}${cache(target)}`,
        target,
        minRuntime,
      });
    }
  }
  return out;
}

/** Every per-workbench cache volume starts with this; `remove` deletes by it. */
export function containerCacheVolumePrefix(name: string): string {
  return `monoceros-${name}-cache-`;
}

/**
 * Root directory holding per-feature source dirs
 * (`<root>/<name>/devcontainer-feature.json`), or null when none is
 * available. When a root is returned and it contains the feature, the
 * CLI builds that feature from local source (copied into
 * `.devcontainer/features/<name>`, referenced as `./features/<name>`)
 * instead of pulling its published GHCR artifact.
 *
 * `MONOCEROS_FEATURES_DIR_OVERRIDE` wins when set — the feature-side
 * analogue of `MONOCEROS_BASE_IMAGE_OVERRIDE` for the runtime image. It
 * lets the prod-installed CLI build features from a checkout's
 * `components/features/`, which is how e2e exercises the BRANCH feature
 * source rather than the last-published one. With no override we use
 * the workbench checkout (dev); failing that, null — a plain prod
 * install then pulls from GHCR. Empty/whitespace-only values are
 * ignored so an accidentally-blank var doesn't suppress the fallback.
 */
function featuresSourceRoot(): string | null {
  const override = process.env.MONOCEROS_FEATURES_DIR_OVERRIDE?.trim();
  if (override && override.length > 0) return override;
  const checkout = workbenchCheckoutRoot();
  return checkout ? path.join(checkout, 'components', 'features') : null;
}

/**
 * Compute the feature list for `opts`. Detects Monoceros-owned refs
 * (`ghcr.io/getmonoceros/monoceros-features/<name>:<tag>`) and, if
 * a local feature source is available (workbench checkout or
 * `MONOCEROS_FEATURES_DIR_OVERRIDE`), rewrites the key to
 * `./features/<name>` and records the source for the copy step.
 *
 * Third-party refs and Monoceros refs without a local source pass
 * through verbatim — devcontainer-cli pulls them from the registry.
 */
export function resolveFeatures(opts: CreateOptions): ResolvedFeature[] {
  const resolved: ResolvedFeature[] = [];

  for (const langSpec of opts.languages) {
    const parsed = parseLanguageSpec(langSpec);
    if (!parsed) continue;
    const entry = LANGUAGE_CATALOG[parsed.name];
    if (!entry) continue;
    // A builtin language stays builtin (no feature install) when it carries
    // no version OR exactly the version the pinned runtime ships. Any other
    // version goes through the upstream feature like the rest.
    if (
      BUILTIN_LANGUAGES.has(parsed.name) &&
      (parsed.version === undefined ||
        parsed.version ===
          builtinLanguageVersion(parsed.name, opts.runtimeVersion))
    ) {
      continue;
    }
    // Catalog defaults first, then the yml's per-language options (the object
    // form — builder edits win over the default), then the spec's version
    // (an explicit `version` always wins).
    const options: Record<string, unknown> = {
      ...(entry.defaultOptions ?? {}),
      ...(opts.languageOptions?.[parsed.name] ?? {}),
    };
    if (parsed.version !== undefined) options.version = parsed.version;
    resolved.push({
      devcontainerKey: entry.feature,
      options,
      persistentHomePaths: [],
      persistentHomeFiles: [],
      workspaceEnv: [],
    });
  }
  // Workspace apt packages: the user's `aptPackages` plus the CLI client tools
  // contributed by the curated services present (ADR 0020), e.g. a postgres
  // service adds `postgresql-client` so `psql` works in the workspace.
  const aptPackages = [
    ...new Set([
      ...(opts.aptPackages ?? []),
      ...serviceClientAptPackages(opts.services),
    ]),
  ].sort();
  if (aptPackages.length > 0) {
    resolved.push({
      devcontainerKey: 'ghcr.io/devcontainers-contrib/features/apt-packages:1',
      options: { packages: aptPackages.join(',') },
      persistentHomePaths: [],
      persistentHomeFiles: [],
      workspaceEnv: [],
    });
  }
  if (opts.features) {
    for (const [rawRef, options] of Object.entries(opts.features)) {
      const match = matchMonocerosFeature(rawRef);
      if (match) {
        const name = match.name;
        // Persistent-home binds come from the descriptor (ADR 0020), dev and
        // prod alike — there is no manifest JSON to read.
        const descriptor = featureDescriptor(name);
        const { paths, files } = descriptorPersistentHome(descriptor);
        // Workspace runtime-env wiring travels with the descriptor (ADR 0021
        // sibling), CLI-side regardless of whether the feature is built from
        // local source or pulled from GHCR.
        const workspaceEnv = descriptor?.feature?.workspaceEnv ?? [];
        // Build from local feature source when available — the checkout's
        // `components/features/<id>/` (dev) or MONOCEROS_FEATURES_DIR_OVERRIDE
        // (e2e). We copy its install.sh and write a freshly generated
        // devcontainer-feature.json (from the descriptor) into
        // `.devcontainer/features/<id>/`. With no source (plain prod install)
        // we fall through to the GHCR-ref passthrough.
        const sourceRoot = featuresSourceRoot();
        const localSourceDir = sourceRoot ? path.join(sourceRoot, name) : null;
        if (descriptor && localSourceDir && existsSync(localSourceDir)) {
          resolved.push({
            devcontainerKey: `./features/${name}`,
            options,
            localSourceDir,
            localName: name,
            generatedManifest: descriptorToFeatureManifest(descriptor),
            persistentHomePaths: paths,
            persistentHomeFiles: files,
            workspaceEnv,
          });
          continue;
        }
        resolved.push({
          devcontainerKey: rawRef,
          options,
          persistentHomePaths: paths,
          persistentHomeFiles: files,
          workspaceEnv,
        });
        continue;
      }
      resolved.push({
        devcontainerKey: rawRef,
        options,
        persistentHomePaths: [],
        persistentHomeFiles: [],
        workspaceEnv: [],
      });
    }
  }
  return resolved;
}

/**
 * The descriptor for a Monoceros feature by id (e.g. `claude-code`), or
 * undefined when it isn't a known feature. Best-effort, never throws.
 */
function featureDescriptor(name: string): Descriptor | undefined {
  try {
    const c = loadDescriptorCatalogSync().get(name);
    return c?.category === 'feature' ? c.descriptor : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Persistent-home binds for a feature, from its descriptor's
 * `feature.persistentHomePaths` / `persistentHomeFiles` (ADR 0020). Both
 * arrays are validated to safe relative subpaths (no `..`, absolute, or shell
 * metacharacters); anything else is dropped — a bad value is a feature-author
 * bug, not something a builder can fix. Empty arrays for an unknown feature.
 */
function descriptorPersistentHome(descriptor: Descriptor | undefined): {
  paths: string[];
  files: PersistentHomeFile[];
} {
  return {
    paths: filterSubpaths(descriptor?.feature?.persistentHomePaths),
    files: filterFileEntries(descriptor?.feature?.persistentHomeFiles),
  };
}

/** Whether a resolved option value gates a `whenOption` block as "on". */
function isOptionEnabled(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') return value !== '' && value !== 'false';
  return false;
}

/**
 * Workspace runtime env contributed by features (the feature-side sibling of
 * `serviceConnectionEnv`, ADR 0021). For each resolved feature, each
 * `feature.workspaceEnv` block whose `whenOption` (if any) resolves truthy is
 * rendered: every var template has its `${optionName}` tokens replaced with
 * the feature's already-resolved option value. The result is injected into the
 * workspace container's environment (compose `environment:` / image-mode
 * `containerEnv`).
 *
 * A var whose rendered value is empty is dropped: when the builder hasn't
 * filled the backing secret yet, emitting an empty env var would only mask
 * the tool's own "not configured" path. This mirrors the atlassian login
 * hooks, which install only when their credentials are present.
 *
 * `${workspaceFolder}` renders to `workspaceFolder`, the workspace path in the
 * container, ahead of any option of the same name.
 */
export function featureWorkspaceEnv(
  features: readonly ResolvedFeature[],
  workspaceFolder: string,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const f of features) {
    for (const block of f.workspaceEnv) {
      if (
        block.whenOption !== undefined &&
        !isOptionEnabled(f.options[block.whenOption])
      ) {
        continue;
      }
      for (const [name, template] of Object.entries(block.vars)) {
        const value = template.replace(
          /\$\{([A-Za-z0-9_]+)\}/g,
          (_, token: string) => {
            if (token === WORKSPACE_FOLDER_TOKEN) return workspaceFolder;
            const v = f.options[token];
            return v === undefined || v === null ? '' : String(v);
          },
        );
        if (value !== '') env[name] = value;
      }
    }
  }
  return env;
}

function filterSubpaths(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (p): p is string =>
      typeof p === 'string' &&
      p.length > 0 &&
      !p.startsWith('/') &&
      !p.includes('..') &&
      HOME_SUBPATH_RE.test(p),
  );
}

/**
 * Accept either bare strings or `{path, initialContent}` objects in
 * `persistentHomeFiles`. Bare string is shorthand for "create an
 * empty file"; the object form lets feature authors provide initial
 * content (e.g. `{}` for a JSON config that the tool refuses to
 * parse when empty).
 */
function filterFileEntries(raw: unknown): PersistentHomeFile[] {
  if (!Array.isArray(raw)) return [];
  const result: PersistentHomeFile[] = [];
  for (const entry of raw) {
    if (typeof entry === 'string') {
      if (isValidHomeSubpath(entry)) {
        result.push({ path: entry, initialContent: '' });
      }
      continue;
    }
    if (
      entry !== null &&
      typeof entry === 'object' &&
      'path' in entry &&
      typeof (entry as { path: unknown }).path === 'string'
    ) {
      const e = entry as { path: string; initialContent?: unknown };
      if (!isValidHomeSubpath(e.path)) continue;
      const initialContent =
        typeof e.initialContent === 'string' ? e.initialContent : '';
      result.push({ path: e.path, initialContent });
    }
  }
  return result;
}

function isValidHomeSubpath(p: string): boolean {
  return (
    p.length > 0 &&
    !p.startsWith('/') &&
    !p.includes('..') &&
    HOME_SUBPATH_RE.test(p)
  );
}

// Home subpaths: dot-prefixed dirs and config-like sub-dirs.
// Restrictive on purpose — only `.foo`, `.foo/bar`, `foo`, `foo/bar`,
// no whitespace, no shell metacharacters.
const HOME_SUBPATH_RE = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/;

interface IdeStateVolume {
  /** Docker volume name. Per-container (carries `<name>`) unless `shared`. */
  volume: string;
  /** In-container mount target (an IDE server/backend sub-directory). */
  target: string;
  /**
   * Minimum runtime version that pre-creates this target node-owned. The
   * mount is only emitted at/above it - on an older image the dir isn't
   * pre-created node-owned, so a fresh volume would initialise root-owned
   * and the IDE server couldn't write into it.
   */
  minRuntime: string;
  /**
   * Machine-wide volume shared by ALL containers (no `<name>` in the
   * name), for content that is identical across containers - e.g. the
   * JetBrains remote backend (a multi-GB download). Like the Traefik
   * proxy singleton, it is reused by name and NOT deleted by `monoceros
   * remove <name>` (other containers depend on it). See ADR 0022.
   */
  shared?: boolean;
}

/**
 * Named volumes that persist an IDE's state across a `monoceros apply`
 * rebuild: installed extensions and user-scoped settings / extension
 * storage. This is the per-IDE allowlist of ADR 0022 (option A),
 * extending the VS-Code-only set of ADR 0015.
 *
 * Why volumes on sub-dirs (not a host bind of the whole dir): the IDE
 * owns its server dir (`bin/` etc.). Taking the whole directory over with
 * a host bind fights that ownership and triggers an endless
 * "configuration changed - rebuild?" loop. Mounting only `extensions/`
 * and `data/User/` leaves the server location under the IDE's control.
 * Named volumes survive container removal (`apply` preserves volumes), so
 * the state outlives a rebuild; the runtime image pre-creates these paths
 * owned by `node` so the fresh volumes initialise node-owned (required
 * for the non-root user). `monoceros remove` deletes them.
 *
 * Returns the full set across IDEs. Callers that mount must filter by the
 * pinned runtime (see `ideStateVolumesForRuntime`); `remove` deletes the
 * whole set (`docker volume rm -f` no-ops on absent ones).
 *
 * In-container server/backend dirs confirmed empirically per IDE:
 *   - VS Code:   `~/.vscode-server`   (since runtime 1.1.0)
 *   - VS Codium: `~/.vscodium-server` (since runtime 1.2.0)
 *   - JetBrains: `~/.cache/JetBrains` + `~/.config/JetBrains` +
 *     `~/.local/share/JetBrains` (since runtime 1.3.0). Only the backend
 *     DISTRIBUTION `~/.cache/JetBrains/RemoteDev/dist` (~3 GB, identical
 *     across containers) is a SHARED volume - downloaded once (since
 *     runtime 1.3.2). Its siblings under RemoteDev (`active/`, `recent/`,
 *     `remote-dev-worker/`) are per-user session state and stay
 *     per-container, as do project indexes / settings / state. The shared
 *     `dist` mount nests inside the per-container `~/.cache/JetBrains`.
 * Zed is not listed yet - add it once its backend dir is confirmed.
 */
export function ideStateVolumes(name: string): IdeStateVolume[] {
  return [
    {
      volume: `monoceros-${name}-vscode-extensions`,
      target: '/home/node/.vscode-server/extensions',
      minRuntime: '1.1.0',
    },
    {
      volume: `monoceros-${name}-vscode-userdata`,
      target: '/home/node/.vscode-server/data/User',
      minRuntime: '1.1.0',
    },
    {
      volume: `monoceros-${name}-vscodium-extensions`,
      target: '/home/node/.vscodium-server/extensions',
      minRuntime: '1.2.0',
    },
    {
      volume: `monoceros-${name}-vscodium-userdata`,
      target: '/home/node/.vscodium-server/data/User',
      minRuntime: '1.2.0',
    },
    // JetBrains (ADR 0022). Only the backend DISTRIBUTION
    // (`~/.cache/JetBrains/RemoteDev/dist`, ~3 GB, identical across
    // containers) is shared machine-wide - downloaded once. The sibling
    // RemoteDev state (`active/`, `recent/`, `remote-dev-worker/`) is
    // per-user session state and stays per-container, inside the
    // per-container `~/.cache/JetBrains` volume; sharing it pooled every
    // container's recent-projects/active-sessions (the "wild" Gateway
    // list). The shared `dist` mount nests two levels into that volume.
    {
      volume: 'monoceros-jetbrains-dist',
      target: '/home/node/.cache/JetBrains/RemoteDev/dist',
      minRuntime: '1.3.2',
      shared: true,
    },
    {
      volume: `monoceros-${name}-jetbrains-cache`,
      target: '/home/node/.cache/JetBrains',
      minRuntime: '1.3.0',
    },
    {
      volume: `monoceros-${name}-jetbrains-config`,
      target: '/home/node/.config/JetBrains',
      minRuntime: '1.3.0',
    },
    {
      volume: `monoceros-${name}-jetbrains-data`,
      target: '/home/node/.local/share/JetBrains',
      minRuntime: '1.3.0',
    },
    // Claude Code's SSH remote server (`claude-ssh`, used by the desktop
    // app attaching over SSH). It binds its rpc socket under
    // `~/.claude/remote/run/<id>/rpc.sock` and chmods it - which fails
    // with EINVAL on the VirtioFS/`fakeowner` host mount that backs
    // `~/.claude` on Docker Desktop (docker/for-mac#6614). A named volume
    // puts the whole `remote/` tree on container-native storage where
    // chmod-on-socket works, and persists the (~230 MB) downloaded server
    // across rebuilds. The rest of `~/.claude` stays host-mounted.
    {
      volume: `monoceros-${name}-claude-remote`,
      target: '/home/node/.claude/remote',
      minRuntime: '1.3.3',
    },
  ];
}

/**
 * The IDE-state volumes mountable on a given pinned runtime: those whose
 * target the image pre-creates node-owned at/above `version`. Unpinned
 * (legacy) yields none. See ADR 0015 / ADR 0022.
 */
export function ideStateVolumesForRuntime(
  name: string,
  version?: string,
): IdeStateVolume[] {
  if (!version) return [];
  return ideStateVolumes(name).filter(
    (v) => compareRuntimeVersions(version, v.minRuntime) >= 0,
  );
}

/**
 * The host-loopback ssh port to publish for the Windows direct-port attach
 * (ADR 0022 revision), or null when it doesn't apply: only on a WSL apply
 * (the Windows desktop app's ssh2 can't run a ProxyCommand) and only when the
 * pinned runtime forwards it (>= 1.3.5). When set, the scaffold publishes
 * `127.0.0.1:<port>:<port>` and sets `MONOCEROS_SSH_PUBLISH_PORT` so
 * `sshd-up.sh` bridges it to the in-container sshd. macOS/Linux: always null
 * (they keep the portless ProxyCommand transport).
 */
export function windowsBridgePort(opts: CreateOptions): number | null {
  return runtimeSupportsHostKeyPinning(opts.runtimeVersion) && isWsl()
    ? windowsSshPort(opts.name)
    : null;
}

export function buildDevcontainerJson(
  opts: CreateOptions,
  dockerMode: DockerMode = 'rootful',
): DevcontainerJson {
  const resolvedFeatures = resolveFeatures(opts);
  const features: Record<string, Record<string, unknown>> = {};
  for (const f of resolvedFeatures) {
    features[f.devcontainerKey] = f.options;
  }

  const featuresField =
    Object.keys(features).length > 0 ? { features } : undefined;

  // Rootless-Docker bind-mount handling is currently a TODO. Earlier
  // attempts (1.6.3 / 1.6.5) appended `,idmap` / `,idmap=true` to the
  // mount string in the belief Docker supports idmapped mounts via
  // `--mount`. It doesn't — verified against the official docs at
  // https://docs.docker.com/engine/storage/bind-mounts/ — there is
  // no `idmap` key in the `--mount` syntax. Podman supports it,
  // Docker presently doesn't expose the kernel feature on the CLI.
  //
  // For now we emit the same mount strings regardless of dockerMode.
  // That leaves the rootless UID-shift problem (host pre-created
  // dirs appear as root in container; container-written files end
  // up at shifted UIDs on the host) unsolved — separate fix needed,
  // most likely via remoteUser=root in rootless mode so the
  // container's "root" maps to the host workspace owner. The
  // dockerMode parameter stays plumbed in so the next attempt can
  // diverge cleanly.
  void dockerMode;
  const idmapSuffix = '';

  // Bind-mounts for per-feature persistent home entries. Source on
  // the host is `<container-dir>/home/<subpath>` (under the
  // localWorkspaceFolder); target inside the container is the same
  // subpath under `/home/node/`. Files and directories both go through
  // the same `type=bind` syntax — docker decides from the source's
  // on-disk type. We pre-create both kinds in writeScaffold so the
  // owner matches the host user (otherwise docker auto-creates as
  // root on Linux, breaking writes inside the container) and so a
  // requested **file** bind doesn't get spawned as a directory.
  const homeMounts: string[] = [];
  for (const sub of persistentHomeSubpaths(resolvedFeatures, opts.languages)) {
    homeMounts.push(
      `source=\${localWorkspaceFolder}/home/${sub},target=/home/node/${sub},type=bind${idmapSuffix}`,
    );
  }

  // VS Code customizations — currently only the `remote.autoForwardPorts`
  // toggle when ports are declared. The default is `false` (Traefik is
  // the single source of truth for external URLs — VS Code's parallel
  // port-forward would be a confusing second URL for the same app).
  // Builders can flip it via `ide.vscodeAutoForward: true` in the
  // yml. See ADR 0007. Other extension hints belong with the feature
  // that needs them (e.g. the claude-code feature recommends
  // `anthropic.claude-code`).
  const ports = opts.ports ?? [];
  const customizationsField =
    ports.length > 0
      ? {
          customizations: {
            vscode: {
              settings: {
                'remote.autoForwardPorts': opts.vscodeAutoForward ?? false,
              },
            },
          },
        }
      : undefined;

  // Bring sshd up for the IDE attach point (ADR 0022). The postStartCommand
  // (a devcontainer lifecycle hook) runs it on apply / `monoceros start`. It
  // does NOT run on a plain `docker restart` / Docker Desktop restart / host
  // reboot - those restart PID 1 but skip the lifecycle hooks, which is why
  // sshd used to stay down until the next `monoceros start` (issue #20). The
  // durable fix is the image entrypoint, which runs `sshd-up.sh` on every
  // start; in image mode that entrypoint only runs as PID 1 when we turn off
  // devcontainer-cli's command override (see overrideCommand below). The
  // postStartCommand stays as the first-run / `monoceros start` path.
  // Runs via sudo (node has passwordless sudo); the image-baked script is
  // idempotent. Gated on the pinned runtime shipping sshd (>= 1.2.0).
  // Pass the Windows ssh-bridge port as an ARGUMENT (not env): the script
  // runs under `sudo`, which strips the environment, so an env var never
  // reaches it. Empty arg on macOS/Linux. sshd-up.sh starts the socat
  // forwarder only when the arg is present.
  const sshBridgePort = windowsBridgePort(opts);
  const sshPostStart = runtimeSupportsSshAttach(opts.runtimeVersion)
    ? {
        postStartCommand: `sudo /usr/local/bin/monoceros-sshd-up.sh${
          sshBridgePort !== null ? ` ${sshBridgePort}` : ''
        }`,
      }
    : {};

  // Feature-contributed workspace runtime env (`feature.workspaceEnv`). In
  // compose mode this rides the workspace service's `environment:` block (see
  // buildComposeYaml); in image mode it becomes a `containerEnv` object on the
  // devcontainer.json, so every process in the container sees it. (Service
  // connection env only exists in compose mode, where services live.)
  const workspaceEnv = {
    ...featureWorkspaceEnv(resolvedFeatures, `/workspaces/${opts.name}`),
    ...languageWorkspaceEnv(opts.languages),
    ...(sshBridgePort
      ? { MONOCEROS_SSH_PUBLISH_PORT: String(sshBridgePort) }
      : {}),
  };
  const containerEnvField =
    Object.keys(workspaceEnv).length > 0
      ? { containerEnv: workspaceEnv }
      : undefined;

  if (needsCompose(opts)) {
    // Deferred services (ADR 0025) are left OUT of runServices so
    // `devcontainer up` does not start them with the workspace; they come up
    // host-side in a second wave after post-create (the clone) has run.
    const eagerServices = opts.services
      .filter((s) => !serviceDefersStart(s))
      .map((s) => s.name);

    // Compose-mode: per-feature persistent home mounts go onto the
    // workspace service in compose.yaml (see buildComposeYaml). The
    // devcontainer.json just references compose. Membership of
    // `monoceros-proxy` is in neither file: apply and start connect the
    // running containers to it (see attachWorkbenchToProxy, #124).
    return {
      name: opts.name,
      dockerComposeFile: 'compose.yaml',
      service: 'workspace',
      ...(eagerServices.length > 0 ? { runServices: eagerServices } : {}),
      workspaceFolder: `/workspaces/${opts.name}`,
      remoteUser: 'node',
      forwardPorts: ports,
      postCreateCommand: '.devcontainer/post-create.sh',
      ...sshPostStart,
      ...(featuresField ?? {}),
      ...(customizationsField ?? {}),
    };
  }

  // Image-mode mounts: per-feature persistent-home binds, plus the VS
  // Code IDE-state volumes (extensions + user settings) — but only when
  // the pinned runtime supports them (ADR 0015/0017); otherwise they'd
  // break on an image without the node-owned dirs.
  const ideMounts = [
    ...ideStateVolumesForRuntime(opts.name, opts.runtimeVersion),
    ...languageCacheVolumes(opts.name, opts.languages, opts.runtimeVersion),
  ].map((v) => `source=${v.volume},target=${v.target},type=volume`);
  const mounts: string[] = [...homeMounts, ...ideMounts];
  const mountsField = mounts.length > 0 ? { mounts } : {};

  // Image-mode workspaces: pin both `workspaceMount` AND
  // `workspaceFolder` explicitly so VS Code's Dev Containers
  // extension knows how the host folder maps into the container.
  //
  // Without these two, "Open Folder in Container" / "Open Workspace
  // in Container" on a `.code-workspace` falls back to passing the
  // raw host path (e.g. `/Users/.../.local/container/sandbox`) as
  // the container-side workspace path. The container of course has
  // no such directory and VS Code aborts with "Arbeitsbereich nicht
  // vorhanden" / "Workspace does not exist". Setting workspaceFolder
  // tells VS Code where the workspace lives inside the container
  // (matches what we already do for compose-mode); workspaceMount
  // pins the bind that puts the host folder there.
  //
  // Source path uses `${localWorkspaceFolder}` — devcontainer-cli
  // expands it to the host folder containing the .devcontainer/, no
  // hand-substitution needed on our side.
  const workspaceMountField = {
    workspaceMount: `source=\${localWorkspaceFolder},target=/workspaces/${opts.name},type=bind,consistency=cached`,
    workspaceFolder: `/workspaces/${opts.name}`,
  };

  // Image-mode: when ports are declared, hook the container into the
  // `monoceros-proxy` network so the Traefik singleton can reach it
  // by yml name (`http://<name>:<port>`). `--network` replaces
  // docker's default bridge — for image-mode that's the only network
  // in play, so swapping is fine. ensureProxy() (called from
  // apply/start) creates the network before this `runArgs` value is
  // used.
  //
  // `--network-alias` pins a stable DNS name on the network: by
  // default devcontainer-cli labels image-mode containers with random
  // names like `thirsty_bartik`, which would make Traefik's backend
  // URL non-deterministic. With the alias we know the route in the
  // dynamic config can always point at `http://<name>:<port>`.
  // Pin a deterministic container name. Without it devcontainer-cli
  // assigns a random name (`thirsty_bartik`), which is impossible to
  // attribute in `docker ps`. `monoceros-<name>` matches the compose-mode
  // workspace container_name, so the workspace container reads the same in
  // both modes. apply removes the prior container (by label) before
  // recreating, so the name is free on rebuild. SSH still resolves by
  // label, not this name. See ADR 0022.
  // `--restart=unless-stopped`: image-mode equivalent of the compose
  // workspace `restart:` - the workspace comes back after a Docker/host
  // restart if it was running, and stays down after a deliberate `monoceros
  // stop` (issue #22).
  const runArgs = [
    '--cap-add=NET_ADMIN',
    `--sysctl=${RESERVED_PORTS_SYSCTL.key}=${RESERVED_PORTS_SYSCTL.value}`,
    `--name=monoceros-${opts.name}`,
    `--restart=${GROUP_RESTART_POLICY}`,
  ];
  if (ports.length > 0) {
    runArgs.push('--network=monoceros-proxy');
    runArgs.push(`--network-alias=${opts.name}`);
  }
  // Windows direct-port attach (ADR 0022 revision): publish the ssh bridge
  // port on host loopback. macOS/Linux: sshBridgePort is null, nothing added.
  if (sshBridgePort !== null) {
    runArgs.push('-p', `127.0.0.1:${sshBridgePort}:${sshBridgePort}`);
  }
  // The workspace limit (ADR 0062). Image mode has no compose file to carry
  // `deploy.resources`, so it goes on the run args.
  if (opts.resources?.memory !== undefined) {
    runArgs.push(`--memory=${opts.resources.memory}`);
  }
  if (opts.resources?.cpus !== undefined) {
    runArgs.push(`--cpus=${opts.resources.cpus}`);
  }

  // Run the image's own ENTRYPOINT + CMD as PID 1 instead of devcontainer-cli's
  // keep-alive override, so the entrypoint's sshd bring-up fires on every
  // container start - the fix for sshd dying after a `docker restart` /
  // Docker Desktop restart / host reboot (issue #20). Only safe at/above the
  // runtime that ships that entrypoint AND a baked keep-alive CMD; older
  // runtimes keep the devcontainer default (we omit the field). Compose mode
  // needs no equivalent: the image entrypoint already runs as PID 1 there.
  const overrideCommandField = runtimeSupportsEntrypointSshd(
    opts.runtimeVersion,
  )
    ? { overrideCommand: false }
    : {};

  return {
    name: opts.name,
    image: resolveRuntimeImage(opts.runtimeVersion),
    remoteUser: 'node',
    ...workspaceMountField,
    ...mountsField,
    runArgs,
    forwardPorts: ports,
    postCreateCommand: '.devcontainer/post-create.sh',
    ...sshPostStart,
    ...overrideCommandField,
    ...(containerEnvField ?? {}),
    ...(featuresField ?? {}),
    ...(customizationsField ?? {}),
  };
}

// Double-quote a YAML scalar, escaping the chars that matter inside a
// double-quoted YAML string. Always quoting keeps arbitrary service env
// values (passwords with `:` / `#` / spaces, interpolated secrets, shell
// commands) safe without pulling in a YAML serializer.
export function composeScalar(value: string): string {
  const escaped = value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t');
  return `"${escaped}"`;
}

/**
 * Docker volume holding one service's own data files (`data:` shorthand).
 *
 * A docker-managed volume, NOT a host bind mount, because the files in it
 * belong to the service process and nothing else: a database's cluster
 * directory is written, owned and ownership-checked by the engine, and no
 * one edits it from the host. Routing it through the host file-sharing
 * layer buys nothing and couples it to that layer's uid semantics — which
 * is exactly what broke: under Docker Desktop's current VirtioFS the
 * entrypoint's `chown` to the service uid no longer reaches the host, so
 * postgres saw a root-owned PGDATA and refused to initialise
 * (`data directory ... has wrong ownership`). Inside a volume the chown is
 * a normal chown on the VM's own filesystem, on every platform, and the
 * same move retires the rootless-Linux uid mismatch. See ADR 0036.
 *
 * Project artifacts the developer DOES edit (a Keycloak realm export, a
 * theme dir) stay bind mounts — they are repo content, not service
 * internals.
 *
 * The name puts `data` in a FIXED position, before the service, so the
 * remainder after the prefix is unambiguously the service name: service
 * names may contain dashes, and a `-data` suffix scheme would also match
 * the IDE-state volume `monoceros-<name>-jetbrains-data`. Keep new
 * `ideStateVolumes` entries out of the `data-` prefix for the same reason.
 */
export function serviceDataVolume(
  containerName: string,
  serviceName: string,
): string {
  return `monoceros-${containerName}-data-${serviceName}`;
}

/**
 * Copy the executables the configured services contribute (descriptor
 * `service.tools`) into `<container>/.monoceros/bin/`, mode 0755.
 *
 * Per-service and not part of the runtime image: a container without
 * keycloak has no keycloak tool, and the tool version follows the CLI that
 * wrote the container, not the image it happens to run. The directory is
 * rewritten on every apply and removed when the last contributing service
 * leaves the yml, so a tool cannot outlive its service.
 */
export async function writeServiceTools(
  services: readonly ResolvedService[],
  monocerosDir: string,
): Promise<void> {
  const binDir = path.join(monocerosDir, 'bin');
  const wanted = services.flatMap((svc) =>
    curatedServiceTools(svc.name).map((file) => ({ svc: svc.name, file })),
  );
  if (wanted.length === 0) {
    await fs.rm(binDir, { recursive: true, force: true });
    return;
  }
  await fs.mkdir(binDir, { recursive: true });
  for (const { svc, file } of wanted) {
    const source = path.join(
      componentsRootDir(),
      'services',
      svc,
      'tools',
      file,
    );
    await fs.copyFile(source, path.join(binDir, file));
    await fs.chmod(path.join(binDir, file), 0o755);
  }
}

/**
 * Every data volume this container's services need, in service order.
 * Feeds the compose `volumes:` declaration, the apply-time migration of an
 * existing `data/<svc>/` directory (`migrateServiceDataVolumes`) and the
 * backup + delete in `remove`.
 */
export function serviceDataVolumes(
  containerName: string,
  services: readonly ResolvedService[],
): string[] {
  return services
    .filter((svc) => svc.volumes.some((v) => v.split(':')[0] === 'data'))
    .map((svc) => serviceDataVolume(containerName, svc.name));
}

// Rewrite a service volume's source segment for the compose file. The
// `data` shorthand maps to the per-service docker volume (see
// serviceDataVolume); any other (relative, validated) host path is a bind
// mount and gets prefixed with `../` to reach up to the container root
// from `.devcontainer/`, where compose runs. The destination + mode
// segments pass through verbatim.
export function composeVolumeSource(
  spec: string,
  serviceName: string,
  containerName: string,
): string {
  const parts = spec.split(':');
  const src = parts[0]!;
  const rest = parts.slice(1).join(':');
  if (src === 'data') {
    return `${serviceDataVolume(containerName, serviceName)}:${rest}`;
  }
  // Host-relative source: strip a leading `./` (compose habit) so the
  // `../` prefix that walks up to the container root stays clean.
  const relative = src.startsWith('./') ? src.slice(2) : src;
  return `../${relative}:${rest}`;
}

// Host source directories to pre-create for service bind-mounts that are
// NOT the `data:` shorthand (e.g. Keycloak's theme dir). Without this,
// Docker auto-creates a missing bind source as a ROOT-owned empty dir and
// the service crashes on first start (Keycloak dies when the configured
// volume dir is absent — common when standing up a brand-new app where the
// realm/theme is to be created inside the running container).
//
// Paths are relative to the container root (same basis as the volume spec).
// Two deliberate exclusions:
//   - Sources at/under a configured repo's clone target (`projects/<repo>`)
//     are left alone: that content comes from the in-container clone
//     (deferStart, ADR 0025), and pre-creating the dir would make
//     `projects/<repo>` exist and silently SKIP the clone-guard.
//   - File-looking sources (last segment has an extension, e.g.
//     `realm.json`) get their PARENT dir created, not the path itself — a
//     file can't be conjured, but the directory it lives in should exist.
export function serviceVolumeHostDirs(
  services: ResolvedService[],
  repos: RepoEntry[] = [],
): string[] {
  const cloneTargets = repos.map((r) => `projects/${r.path}`);
  const dirs = new Set<string>();
  for (const svc of services) {
    for (const vol of svc.volumes) {
      const src = vol.split(':')[0]!;
      if (src === 'data') continue; // a docker volume, nothing to pre-create
      const rel = src.startsWith('./') ? src.slice(2) : src;
      // Covered by a repo clone → the clone provides it; don't pre-create.
      if (cloneTargets.some((t) => rel === t || rel.startsWith(`${t}/`))) {
        continue;
      }
      const slash = rel.lastIndexOf('/');
      const lastSeg = slash === -1 ? rel : rel.slice(slash + 1);
      const dir = lastSeg.includes('.')
        ? slash === -1
          ? '' // file at the container root — nothing to create
          : rel.slice(0, slash)
        : rel;
      if (dir) dirs.add(dir);
    }
  }
  return [...dirs];
}

// Hand-rolled YAML for compose.yaml. The shape is narrow enough that
// avoiding a YAML dependency outweighs the cost of careful indentation.
//
// `dockerMode` is plumbed in for symmetry with buildDevcontainerJson
// and future rootless-specific tweaks, but currently unused (see the
// TODO in buildDevcontainerJson re: docker not exposing idmap on
// `--mount`).
export function buildComposeYaml(
  opts: CreateOptions,
  dockerMode: DockerMode = 'rootful',
): string {
  void dockerMode;
  // No container joins `monoceros-proxy` here, although the workspace (with
  // ports) and every exposed service (`httpPort`) sit on it. Compose adds the
  // service name as an alias on every network a service joins, so two
  // workbenches running keycloak would both answer to `keycloak` on that
  // machine-wide network, whatever alias is declared next to it (#124). Apply
  // and start connect the running containers instead, under the prefixed alias
  // only (attachWorkbenchToProxy).
  const sshBridgePort = windowsBridgePort(opts);
  const lines: string[] = ['services:'];

  const ideVolumes = [
    ...ideStateVolumesForRuntime(opts.name, opts.runtimeVersion),
    ...languageCacheVolumes(opts.name, opts.languages, opts.runtimeVersion),
  ];

  lines.push('  workspace:');
  lines.push(`    image: ${resolveRuntimeImage(opts.runtimeVersion)}`);
  // Deterministic container name, matching image-mode's `--name`. Compose
  // would otherwise name it `<project>-workspace-1`; this makes the
  // workspace container read as `monoceros-<name>` in `docker ps` in both
  // modes. The aux services keep their compose-generated names; removal is
  // by compose-project label, so the rename doesn't affect it.
  lines.push(`    container_name: monoceros-${opts.name}`);
  lines.push("    command: 'sleep infinity'");
  // Come back after a Docker/host restart if the group was running (issue
  // #22). A deliberate `monoceros stop` (real `compose stop`) keeps it down.
  lines.push(`    restart: ${GROUP_RESTART_POLICY}`);
  // No `user:` directive here — the runtime image's entrypoint runs as
  // root to set up iptables, then drops to the `node` user via gosu
  // before exec'ing the command. NET_ADMIN is required for that
  // iptables setup; see ADR 0002.
  lines.push('    cap_add:');
  lines.push('      - NET_ADMIN');
  // Same reservation as image-mode's `--sysctl`.
  lines.push('    sysctls:');
  lines.push(
    `      ${RESERVED_PORTS_SYSCTL.key}: ${composeScalar(RESERVED_PORTS_SYSCTL.value)}`,
  );
  // Windows direct-port attach (ADR 0022 revision): publish the ssh bridge
  // port on host loopback. macOS/Linux: sshBridgePort is null, nothing added.
  if (sshBridgePort !== null) {
    lines.push('    ports:');
    lines.push(`      - "127.0.0.1:${sshBridgePort}:${sshBridgePort}"`);
  }
  lines.push(...composeLimitLines(opts.resources));
  lines.push('    volumes:');
  lines.push(`      - ..:/workspaces/${opts.name}:cached`);
  // Per-feature persistent home subpaths (dirs and files alike).
  // Paths inside compose.yaml are relative to the .devcontainer/
  // directory; `..` walks up to the container root, where `home/`
  // lives. Docker reads the host-side inode type to decide whether
  // the mount target inside the container is a file or a directory.
  const resolvedFeatures = resolveFeatures(opts);
  for (const sub of persistentHomeSubpaths(resolvedFeatures, opts.languages)) {
    lines.push(`      - ../home/${sub}:/home/node/${sub}`);
  }
  // VS Code IDE-state persistence (extensions + user settings) via named
  // volumes — see ideStateVolumes / ADR 0015. Gated on the pinned
  // runtime version; declared at the top-level `volumes:` block below.
  for (const v of ideVolumes) {
    lines.push(`      - ${v.volume}:${v.target}`);
  }
  // Per-instance service connection env (`<NAME>_URL`, …; ADR 0021) plus any
  // feature-contributed workspace env (`feature.workspaceEnv`, e.g. atlassian
  // forge → FORGE_EMAIL/FORGE_API_TOKEN). Both land in the workspace
  // container's process environment, visible to every process.
  const wsEnv: Record<string, string> = {
    // The workspace's own name on the workbench network. It was briefing prose
    // only, which meant a Caddyfile had to hardcode `workspace` - with the var
    // the same file works here and in a deployment where the host differs.
    WORKSPACE_HOST: 'workspace',
    ...serviceConnectionEnv(opts.services, {
      containerName: opts.name,
      ...(opts.proxyHostPort !== undefined
        ? { hostPort: opts.proxyHostPort }
        : {}),
    }),
    ...featureWorkspaceEnv(resolvedFeatures, `/workspaces/${opts.name}`),
    ...languageWorkspaceEnv(opts.languages),
    ...(sshBridgePort
      ? { MONOCEROS_SSH_PUBLISH_PORT: String(sshBridgePort) }
      : {}),
  };
  const wsEnvKeys = Object.keys(wsEnv);
  if (wsEnvKeys.length > 0) {
    lines.push('    environment:');
    for (const k of wsEnvKeys) {
      lines.push(`      ${k}: ${composeScalar(wsEnv[k]!)}`);
    }
  }
  for (const svc of opts.services) {
    // `${VAR}` env values were already resolved against <name>.env in
    // apply, so everything here is a literal. Per-service data dirs are
    // bind-mounted from the host (`data:` volume shorthand → ../data/<name>)
    // so DB content is visible at `<container-dir>/data/<name>/` and is
    // part of remove-backups. See ADR 0003. Pre-created in writeScaffold
    // so docker doesn't auto-mkdir them as root.
    lines.push(`  ${svc.name}:`);
    lines.push(`    image: ${svc.image}`);
    // Deferred services (ADR 0025) carry a compose profile so the
    // profile-less `devcontainer up` skips them; the host-side second wave
    // brings them up with `--profile`. Without this, devcontainer-cli's
    // `docker compose up -d` starts every (non-profiled) service in the
    // first wave — before the repo clone — defeating the deferral.
    if (serviceDefersStart(svc)) {
      lines.push('    profiles:');
      lines.push(`      - ${DEFERRED_SERVICE_PROFILE}`);
    }
    // `user:` lets an image that runs as a fixed non-root uid write its
    // host bind-mounted data dir (the apply-created dir is owned by the
    // apply user; on native Linux the container uid can't write it and
    // exits). E.g. rustfs runs as root via this. See ADR 0021 / descriptor.
    if (svc.user !== undefined) {
      lines.push(`    user: ${composeScalar(svc.user)}`);
    }
    // Default the whole group to `unless-stopped` (issue #22) so a service
    // comes back with the workspace after a Docker/host restart. An explicit
    // per-service `restart:` in the yml overrides the default (e.g. `no` to
    // opt a single service out).
    lines.push(`    restart: ${svc.restart ?? GROUP_RESTART_POLICY}`);
    if (svc.command !== undefined) {
      lines.push(`    command: ${composeScalar(svc.command)}`);
    }
    lines.push(...composeLimitLines(svc.resources));
    const envKeys = Object.keys(svc.env);
    if (envKeys.length > 0) {
      lines.push('    environment:');
      for (const k of envKeys) {
        lines.push(`      ${k}: ${composeScalar(svc.env[k]!)}`);
      }
    }
    if (svc.volumes.length > 0) {
      lines.push('    volumes:');
      for (const vol of svc.volumes) {
        lines.push(`      - ${composeVolumeSource(vol, svc.name, opts.name)}`);
      }
    }
    if (svc.healthcheck) {
      const hc = svc.healthcheck;
      lines.push('    healthcheck:');
      if (Array.isArray(hc.test)) {
        // Compose exec-form: a flow sequence of quoted args.
        lines.push(`      test: [${hc.test.map(composeScalar).join(', ')}]`);
      } else {
        lines.push(`      test: ${composeScalar(hc.test)}`);
      }
      if (hc.interval) lines.push(`      interval: ${hc.interval}`);
      if (hc.timeout) lines.push(`      timeout: ${hc.timeout}`);
      if (hc.retries !== undefined) lines.push(`      retries: ${hc.retries}`);
      if (hc.startPeriod) {
        lines.push(`      start_period: ${hc.startPeriod}`);
      }
    }
  }

  // Top-level declaration of the named volumes: IDE state (extensions +
  // user settings, ADR 0015) and per-service data (ADR 0036). `name:` pins
  // the exact Docker volume name (no compose project prefix) so the names
  // match image-mode and `monoceros remove` can find and delete them
  // deterministically. The IDE set is empty when the pinned runtime
  // predates it.
  const declaredVolumes = [
    ...ideVolumes.map((v) => v.volume),
    ...serviceDataVolumes(opts.name, opts.services),
  ];
  if (declaredVolumes.length > 0) {
    lines.push('volumes:');
    for (const volume of declaredVolumes) {
      lines.push(`  ${volume}:`);
      lines.push(`    name: ${volume}`);
    }
  }

  return lines.join('\n') + '\n';
}

/**
 * `deploy.resources.limits` for one compose service (ADR 0062): what Docker
 * turns into the container's `memory.max` and `cpu.max`. Empty without a
 * limit.
 */
function composeLimitLines(resources: ResourceLimits | undefined): string[] {
  if (resources?.memory === undefined && resources?.cpus === undefined) {
    return [];
  }
  return [
    '    deploy:',
    '      resources:',
    '        limits:',
    ...(resources.memory !== undefined
      ? [`          memory: ${resources.memory}`]
      : []),
    ...(resources.cpus !== undefined
      ? [`          cpus: "${resources.cpus}"`]
      : []),
  ];
}

interface CodeWorkspaceFolder {
  path: string;
  name?: string;
}

interface CodeWorkspaceFile {
  folders: CodeWorkspaceFolder[];
  extensions?: { recommendations: string[] };
}

// Generic, container-independent label for the workspace-root folder.
// Without a `name`, VS Code falls back to the container directory's
// basename — which collides visually with a repo root of the same name
// (a repo cloned into projects/<container-name> then shows two
// identical Explorer entries). A fixed, branded label disambiguates the
// root and reads as intentional. See ADR 0016. (Monoceros is the
// unicorn constellation.)
const WORKSPACE_ROOT_LABEL = '🦄 Monoceros';

// Host → VS Code extensions to *recommend* when a repo from that host
// is present. Context-derived (inferred from the repo URL), so these
// are soft recommendations, not auto-installs. bitbucket.org is
// deliberately absent — its `Atlassian.atlascode` extension is
// auto-installed by the atlassian feature when that feature is in the
// yml, so recommending it here would be redundant. See ADR 0016.
const REPO_HOST_EXTENSIONS: Readonly<Record<string, readonly string[]>> = {
  'github.com': [
    'github.vscode-pull-request-github',
    'GitHub.vscode-github-actions',
  ],
  'gitlab.com': ['GitLab.gitlab-workflow'],
};

/**
 * Extract the bare host from a git repo URL. Handles the three forms
 * the repo model accepts: `https://host/…`, `scp`-style
 * `git@host:path`, and `ssh://git@host[:port]/…`. Returns the
 * lowercased host (no port, no userinfo), or null when none can be
 * parsed — recommendation lookup just skips a null.
 */
export function extractRepoHost(url: string): string | null {
  // scheme://[user@]host[:port]/path
  const schemeMatch = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/]+@)?([^/:]+)/i.exec(url);
  if (schemeMatch) return schemeMatch[1]!.toLowerCase();
  // scp-style: [user@]host:path
  const scpMatch = /^(?:[^@/]+@)?([^/:]+):/.exec(url);
  if (scpMatch) return scpMatch[1]!.toLowerCase();
  return null;
}

/**
 * Compute the deduped, sorted set of context-derived extension
 * recommendations for `opts`, aggregated across every curated component
 * that declares `vscodeExtensions` — languages, services and features —
 * plus the host-specific extensions for each repo. This is the one surface
 * both attach modes (Dev-Containers and the SSH default, ADR 0022) read,
 * so it must include features too (their manifest auto-install only fires
 * on a Dev-Containers attach). See ADR 0016.
 */
export function computeExtensionRecommendations(opts: CreateOptions): string[] {
  const recs = new Set<string>();
  // Languages (ADR 0016): the curated language descriptor's recommended
  // extensions (e.g. python → ms-python.*, go → golang.go).
  for (const langSpec of opts.languages) {
    const parsed = parseLanguageSpec(langSpec);
    if (!parsed) continue;
    for (const ext of LANGUAGE_CATALOG[parsed.name]?.vscodeExtensions ?? []) {
      recs.add(ext);
    }
  }
  // Services (e.g. a DB client when postgres/mysql/redis is present).
  for (const svc of opts.services) {
    for (const ext of serviceEntryFor(svc)?.vscodeExtensions ?? []) {
      recs.add(ext);
    }
  }
  // Features: previously left out (they auto-install via the published
  // manifest's customizations), but that only fires on a Dev-Containers
  // attach — over the SSH-attach default (ADR 0022) it never runs. So we
  // also recommend them here, the one surface both attach modes read.
  for (const rawRef of Object.keys(opts.features ?? {})) {
    const match = matchMonocerosFeature(rawRef);
    const descriptor = match ? featureDescriptor(match.name) : undefined;
    for (const ext of descriptor?.feature?.vscodeExtensions ?? []) {
      recs.add(ext);
    }
  }
  for (const repo of opts.repos ?? []) {
    const host = extractRepoHost(repo.url);
    if (!host) continue;
    for (const ext of REPO_HOST_EXTENSIONS[host] ?? []) {
      recs.add(ext);
    }
  }
  return [...recs].sort((a, b) => a.localeCompare(b));
}

/**
 * The `<name>.code-workspace` file VS Code uses to open the solution as
 * a multi-root workspace. The first entry is `.` (labelled with a
 * generic root name) so the workspace root stays available in the
 * Explorer. Each repo added via `monoceros add-repo` appears as a
 * sibling root pointing at `projects/<name>/`. Context-derived
 * extension recommendations (DB client, repo-host tooling) ride along
 * under `extensions.recommendations`.
 */
export function buildCodeWorkspaceJson(opts: CreateOptions): CodeWorkspaceFile {
  const folders: CodeWorkspaceFolder[] = [
    { path: '.', name: WORKSPACE_ROOT_LABEL },
  ];
  // Sort repos by path so the Explorer order is deterministic and
  // doesn't depend on insertion order. (Clone order in post-create
  // stays as-added so deps still work.)
  const sortedRepos = [...(opts.repos ?? [])].sort((a, b) =>
    a.path.localeCompare(b.path),
  );
  for (const repo of sortedRepos) {
    // The folder's display label is the leaf segment of the path
    // (the deepest folder name). VS Code shows it in the Explorer
    // tree; for nested clones (`apps/web`) we want `web`, not the
    // whole path.
    const label = repo.path.split('/').pop() ?? repo.path;
    folders.push({ path: `projects/${repo.path}`, name: label });
  }
  const recommendations = computeExtensionRecommendations(opts);
  return {
    folders,
    ...(recommendations.length > 0 ? { extensions: { recommendations } } : {}),
  };
}

/**
 * Merge a generator-produced workspace into whatever the builder may
 * have hand-edited into the on-disk file. The `.code-workspace` is
 * conceptually a builder artifact — VS Code lets people add local
 * folders to it, drop in `settings:` / `extensions:` blocks, reorder
 * roots, etc. A blind overwrite on every `apply` would silently nuke
 * all of that.
 *
 * Merge rules (favour-builder):
 *
 *   - Every folder the builder has in their `folders[]` stays, in
 *     the same order. We don't touch labels or paths the user
 *     already wrote — with one exception: the workspace-root (`.`)
 *     label is generator-owned and is filled in when the existing `.`
 *     entry has no `name` (so a container made before the label
 *     existed picks it up on re-apply). A deliberate rename of `.` is
 *     still preserved.
 *   - Any folder from the generator that ISN'T present in the
 *     builder's `folders[]` (matched by `path`) is appended at the
 *     end. That covers the typical case "I just added a new repo via
 *     `monoceros add-repo` and want it to show up automatically".
 *   - Folders that exist in the builder file but no longer come from
 *     the generator (e.g. yml repo removed) are NOT dropped — the
 *     builder may have kept the folder around on purpose. Cleanup
 *     is a manual edit.
 *   - `extensions.recommendations` is unioned: the builder's entries
 *     stay (in order), generator-derived ones not already present are
 *     appended, and nothing is auto-removed. Sibling keys like
 *     `unwantedRecommendations` (the builder's escape hatch to suppress
 *     a recommendation) carry through verbatim.
 *   - Top-level fields other than `folders` / `extensions` (e.g.
 *     `settings`, `launch`, `tasks`, `remoteAuthority`) carry through
 *     verbatim.
 *   - If `existing` is null / undefined / unparseable / missing
 *     `folders`, the generator output is taken as-is.
 *
 * Pure function — no I/O. `writeScaffold` is the one site that
 * reads + writes; this just transforms.
 */
export function mergeCodeWorkspace(
  existing: unknown,
  generated: CodeWorkspaceFile,
): Record<string, unknown> {
  // Bail out to the generator when the existing file isn't a sane
  // workspace document. We could try to repair partial shapes but
  // the simpler invariant is: a hand-edit that breaks JSON or drops
  // `folders` is the builder's problem to fix.
  if (
    !existing ||
    typeof existing !== 'object' ||
    Array.isArray(existing) ||
    !Array.isArray((existing as { folders?: unknown }).folders)
  ) {
    return { ...generated };
  }
  const existingObj = existing as Record<string, unknown>;
  const existingFolders = existingObj.folders as CodeWorkspaceFolder[];
  const existingPaths = new Set(
    existingFolders
      .map((f) => (f && typeof f === 'object' ? f.path : undefined))
      .filter((p): p is string => typeof p === 'string'),
  );

  // Preserve builder-side folders verbatim; append generator-only ones.
  const merged: CodeWorkspaceFolder[] = [...existingFolders];
  for (const g of generated.folders) {
    if (!existingPaths.has(g.path)) merged.push(g);
  }

  // The workspace-root (`.`) label is generator-owned. The append loop
  // above never touches an existing `.` entry (its path is already
  // present), so a container materialized before the label existed —
  // or any pre-existing file with a bare `{ path: "." }` — would never
  // pick up the generic name on re-apply. Fill it in here. A *deliberate*
  // builder rename of `.` is preserved: we only set the name when the
  // existing entry has none.
  const generatedRootName = generated.folders.find((f) => f.path === '.')?.name;
  if (generatedRootName) {
    const idx = merged.findIndex(
      (f) => f && typeof f === 'object' && f.path === '.',
    );
    if (idx >= 0 && !merged[idx]!.name) {
      merged[idx] = { ...merged[idx]!, name: generatedRootName };
    }
  }

  // Top-level pass-through: keep all builder-set keys, overwrite
  // only `folders`. Order: builder's keys first (to keep their
  // structure recognizable on round-trip), then folders.
  const out: Record<string, unknown> = { ...existingObj };
  out.folders = merged;

  // Union `extensions.recommendations`: builder entries first (verbatim
  // order), generator-only ones appended, deduped. Any other extension
  // keys the builder set (notably `unwantedRecommendations`) survive via
  // the `...existingExt` spread. When the generator has no
  // recommendations, the builder's `extensions` (if any) already passed
  // through untouched in the spread above.
  const generatedRecs = generated.extensions?.recommendations ?? [];
  if (generatedRecs.length > 0) {
    const existingExtRaw = existingObj.extensions;
    const existingExt =
      existingExtRaw &&
      typeof existingExtRaw === 'object' &&
      !Array.isArray(existingExtRaw)
        ? (existingExtRaw as Record<string, unknown>)
        : {};
    const existingRecs = Array.isArray(existingExt.recommendations)
      ? (existingExt.recommendations as unknown[]).filter(
          (r): r is string => typeof r === 'string',
        )
      : [];
    const existingRecSet = new Set(existingRecs);
    const mergedRecs = [...existingRecs];
    for (const r of generatedRecs) {
      if (!existingRecSet.has(r)) mergedRecs.push(r);
    }
    out.extensions = { ...existingExt, recommendations: mergedRecs };
  }

  return out;
}

// Explorer denoise for the workspace-root (`.`) folder. The root holds
// the whole materialized scaffold; the builder only cares about a few
// entries. These globs hide the rest, leaving `home/`, `logs/`,
// `AGENTS.md`, and `CLAUDE.md` visible. `.vscode` hides itself (the
// exclude only affects the Explorer view, not whether VS Code reads the
// settings). This MUST live in a folder-scoped
// `<root>/.vscode/settings.json` — a workspace-wide `files.exclude` in
// the `.code-workspace` would also hide these names inside the project
// repo roots (a repo's own `.gitignore` / `data/`). See ADR 0016.
const ROOT_DENOISE_EXCLUDES: Readonly<Record<string, boolean>> = {
  '.devcontainer': true,
  '.monoceros': true,
  '.vscode': true,
  '.gitignore': true,
  data: true,
  projects: true,
  '*.code-workspace': true,
};

/**
 * Merge the Monoceros root-denoise `files.exclude` into whatever the
 * builder may have written into `<root>/.vscode/settings.json`. Pure
 * function — `writeScaffold` does the I/O.
 *
 * Favour-builder, like `mergeCodeWorkspace`: every builder-set top-level
 * setting is preserved; only `files.exclude` is touched, and even there
 * the builder's own entries are unioned in (Monoceros keys win on a
 * literal collision, but a builder adding their own hide survives). A
 * null / non-object / unparseable `existing` yields just our excludes.
 */
export function mergeVscodeSettings(
  existing: unknown,
): Record<string, unknown> {
  const base =
    existing && typeof existing === 'object' && !Array.isArray(existing)
      ? (existing as Record<string, unknown>)
      : {};
  const existingExclude =
    base['files.exclude'] &&
    typeof base['files.exclude'] === 'object' &&
    !Array.isArray(base['files.exclude'])
      ? (base['files.exclude'] as Record<string, unknown>)
      : {};
  return {
    ...base,
    'files.exclude': { ...existingExclude, ...ROOT_DENOISE_EXCLUDES },
  };
}

/**
 * Content for `.monoceros/global-gitignore`, git's `core.excludesFile` for
 * every repo in the container. `.monoceros/` is unconditional; a feature that
 * writes build output into the analysed repo adds its directory.
 *
 * Exported for the test: the point of the file is that nothing lands in a
 * builder's tracked `.gitignore`, and that is worth pinning.
 */
export function globalGitignoreContent(
  features: CreateOptions['features'],
): string {
  const lines = ['.monoceros/'];
  const hasGraphify = Object.keys(features ?? {}).some(
    (ref) => matchMonocerosFeature(ref)?.name === 'graphify',
  );
  if (hasGraphify) lines.push('graphify-out/');
  return `${lines.join('\n')}\n`;
}

/**
 * Generate the `post-create.sh` content for a solution. Base sections
 * (git include + pnpm install) are fixed. The `installUrls` and
 * `repos` sections are appended only when those yml fields are
 * populated.
 */
export function buildPostCreateScript(opts: CreateOptions): string {
  const lines: string[] = [
    '#!/usr/bin/env bash',
    'set -euo pipefail',
    '',
    '# Inherit host-side git identity (user.name / user.email) captured',
    '# into .monoceros/gitconfig by `monoceros apply`. Container-local',
    "# git config loads first; the include below merges the host's",
    '# identity values in.',
    `git config --global include.path "/workspaces/${opts.name}/.monoceros/gitconfig"`,
    '',
    "# Container-global gitignore: keeps each app's .monoceros/ launch-config",
    '# dir out of the app repo by default. Per-app opt-in re-includes it.',
    `git config --global core.excludesFile "/workspaces/${opts.name}/.monoceros/global-gitignore"`,
    '',
    '# A new repository starts on main, as on GitHub and GitLab. Without this',
    '# git still names the branch master.',
    'git config --global init.defaultBranch main',
    '',
    '# Per-feature refresh hooks (ADR 0054). A feature whose tool talks to a',
    '# cloud service and releases constantly drops a script into',
    '# /usr/local/share/monoceros/refresh.d/ during its install.sh. The tool',
    '# version lives in a cached image layer, and this container was just',
    '# recreated from that layer, so without this pass the builder starts on',
    '# whatever was current when the layer was first built — and loses any',
    '# self-update the previous container had applied. Each hook compares the',
    '# installed version against the published one and installs only on a',
    '# difference, so the common case costs one version check.',
    '#',
    '# Runs BEFORE the login hooks below: a login belongs to the tool version',
    '# the builder is about to use, not to the one being replaced.',
    '#',
    '# Best-effort by construction. No network, a registry outage or a broken',
    '# upstream release must never fail an apply — the tool from the image is',
    '# still there and still works. A failing hook warns and the pass',
    '# continues with the next one.',
    `REFRESH_LOG="${refreshLogInContainer(opts.name)}"`,
    'mkdir -p "$(dirname "$REFRESH_LOG")"',
    'rm -f "$REFRESH_LOG"',
    '',
    '# The version a hook installed is gone with the container, so a copy of it',
    '# is kept in the workspace (ADR 0080) and put back before the hook runs. A',
    '# failed update then leaves the last version, not the one from the image.',
    ...keptToolsShell(`/workspaces/${opts.name}`),
    '',
    'if [ -d /usr/local/share/monoceros/refresh.d ]; then',
    '  for hook in /usr/local/share/monoceros/refresh.d/*.sh; do',
    '    [ -f "$hook" ] || continue',
    '    echo "→ refresh hook: $(basename "$hook")"',
    '    name="$(basename "$hook" .sh)"',
    '    # The commands this hook keeps current, none for a feature we do not know',
    ...refreshedCommandsCase(opts.features),
    '    # A local build (dev) stays what it is',
    '    case "$(cat "/usr/local/share/monoceros/$name/source" 2>/dev/null || true)" in',
    '      local*) set -- ;;',
    '    esac',
    '    [ $# -eq 0 ] || restore_tool "$@" || true',
    '    if ! MONOCEROS_REFRESH_LOG="$REFRESH_LOG" bash "$hook"; then',
    '      echo "  ! refresh hook failed: $(basename "$hook")" >&2',
    "      printf '%s: could not check for updates\\n' \\",
    '        "$(basename "$hook" .sh)" >>"$REFRESH_LOG" 2>/dev/null || true',
    '    fi',
    '    [ $# -eq 0 ] || keep_tool "$@" || true',
    '  done',
    'fi',
    '',
    '# Per-feature post-create hooks. Each Monoceros-curated feature',
    '# may drop a script into /usr/local/share/monoceros/post-create.d/',
    '# during its install.sh — typical job is a non-interactive login',
    '# against bind-mounted state under /home/node, using the option',
    '# values the feature received as env vars at install time. Scripts',
    '# run in lexicographic order, each in its own subshell.',
    '#',
    '# A failing hook warns and the pass continues (ADR 0054). It used to',
    '# abort the whole of post-create under `set -e`, which meant one',
    "# feature's expired credential took down every later hook, the feature",
    '# notes and the workspace dependency install with it.',
    'if [ -d /usr/local/share/monoceros/post-create.d ]; then',
    '  for hook in /usr/local/share/monoceros/post-create.d/*.sh; do',
    '    [ -f "$hook" ] || continue',
    '    echo "→ post-create hook: $(basename "$hook")"',
    '    bash "$hook" || echo "  ! post-create hook failed: $(basename "$hook")" >&2',
    '  done',
    'fi',
    '',
    "# Feature notes: a feature's install.sh may leave a line under",
    '# /usr/local/share/monoceros/notes.d/ when it made a decision the builder',
    '# should know about (a version it could not install, a credential it did',
    '# not get). Copy them into the workspace, where they are host-visible, so',
    '# `apply` can print them in its summary. The build log is not a channel:',
    '# it scrolls past behind the spinner, and on a cached rebuild the install',
    '# does not run at all while the condition still holds.',
    `mkdir -p "${notesDirInContainer(opts.name)}"`,
    `rm -f "${notesDirInContainer(opts.name)}"/*.txt 2>/dev/null || true`,
    'if [ -d /usr/local/share/monoceros/notes.d ]; then',
    '  for note in /usr/local/share/monoceros/notes.d/*.txt; do',
    '    [ -f "$note" ] || continue',
    `    cp "$note" "${notesDirInContainer(opts.name)}/" 2>/dev/null || true`,
    '  done',
    'fi',
    '',
    '# Bring up Node dependencies if the workspace has a package.json.',
    'if [ -f package.json ]; then',
    '  pnpm install',
    'fi',
  ];

  // CLI client tools for curated services that ship as global npm packages
  // (e.g. mongodb → mongosh). Guarded so an already-installed client is a
  // no-op on subsequent starts; installed as the runtime user into the
  // node-owned npm prefix (ADR 0018). apt clients go through the
  // apt-packages feature instead (build-time).
  const clientNpm = serviceClientNpmPackages(opts.services);
  if (clientNpm.length > 0) {
    lines.push(
      '',
      '# CLI clients for the curated services (global npm installs).',
    );
    for (const pkg of clientNpm) {
      lines.push(
        `command -v ${pkg} >/dev/null 2>&1 || npm install -g --no-audit --no-fund ${pkg}`,
      );
    }
  }

  if (opts.installUrls && opts.installUrls.length > 0) {
    lines.push(
      '',
      '# Custom install URLs added via `monoceros add-from-url`. Each is',
      '# fetched and piped to `sh` on every container rebuild. URLs run',
      '# in insertion order so later installs can build on earlier ones.',
      '#',
      '# Why `sh` (not `bash`): most install scripts target POSIX `sh`',
      '# and some (starship, rustup, …) explicitly refuse to run under',
      '# `bash`. Outer `set -o pipefail` in this script makes a curl',
      '# failure abort the post-create as expected.',
      `echo "→ Running ${opts.installUrls.length} install URL(s) added via add-from-url…"`,
    );
    for (const url of opts.installUrls) {
      lines.push(`echo "→ ${url}"`, `curl -fsSL "${url}" | sh`);
    }
  }

  // Anything that clones over https inside the container needs the helper: a
  // declared repo, or an agent plugin marketplace. Gating it on repos alone
  // left a plugin-only workbench with a credentials file nothing read, and a
  // clone that died asking for a password.
  const clonesOverHttps =
    (opts.repos ?? []).some((r) => r.url.startsWith('https://')) ||
    (opts.pluginMarketplaceUrls ?? []).length > 0;
  if (clonesOverHttps) {
    lines.push(
      '',
      '# Wire git to the per-dev-container credentials file populated',
      '# by `monoceros apply` (via `git credential fill` on the host).',
      '# Path uses the workspace bind-mount so the file is reachable',
      '# from inside the container.',
      `git config --global credential.helper "store --file=/workspaces/${opts.name}/.monoceros/git-credentials"`,
    );
  }

  if (opts.repos && opts.repos.length > 0) {
    lines.push(
      '',
      '# Repos managed by `monoceros add-repo`. Each entry is cloned',
      '# into `projects/<path>/` if (and only if) the directory does',
      '# not exist yet. Existing project subfolders are left alone so',
      '# local changes survive `monoceros apply` rebuilds. Nested',
      '# `<path>` (e.g. apps/web) is created via `mkdir -p` before the',
      '# clone so the parent directories exist.',
      'mkdir -p projects',
      '',
      '# Per-feature post-clone hooks (ADR 0074): a feature may drop a script',
      '# into /usr/local/share/monoceros/post-clone.d/ that does something with',
      '# each cloned repository, given its path. Run for every repository on',
      '# every apply, so the hooks are idempotent; a failing one only warns.',
      'run_post_clone() {',
      '  [ -d "$1/.git" ] || return 0',
      '  for hook in /usr/local/share/monoceros/post-clone.d/*.sh; do',
      '    [ -f "$hook" ] || continue',
      '    bash "$hook" "$PWD/$1" || echo "  ! The post-clone hook of the $(basename "$hook" .sh) feature failed for $1; its output above shows why." >&2',
      '  done',
      '}',
    );
    for (const repo of opts.repos) {
      // For nested paths (`apps/web`), make sure the parent dir
      // exists before git clone — otherwise git fails with "could
      // not create work tree dir".
      const parent = repo.path.includes('/')
        ? repo.path.slice(0, repo.path.lastIndexOf('/'))
        : null;
      if (parent) {
        lines.push(`mkdir -p "projects/${parent}"`);
      }
      const url = cloneUrl(repo.url);
      // A clone that fails (a private repo with no token yet, a
      // transient network blip) must NOT abort post-create under
      // `set -e`: everything before this point (feature logins, pnpm
      // install, install URLs) already ran, and the CLI's own
      // repo-access notice promises the container comes up so the
      // builder can set a token and re-apply. So we soft-fail the
      // clone, warn, and remove any partial checkout git left behind
      // so the `[ ! -d ]` guard retries cleanly on the next apply.
      lines.push(
        `if [ ! -d "projects/${repo.path}" ]; then`,
        `  echo "→ Cloning ${repo.path} from ${url}…"`,
        `  if ! git clone "${url}" "projects/${repo.path}"; then`,
        `    echo "⚠ Could not clone ${repo.path} from ${url} — skipping." >&2`,
        `    echo "  If it is private, the token is missing or lacks the required scopes — set it and re-apply (see the repo-access notice)." >&2`,
        `    rm -rf "projects/${repo.path}"`,
        `  fi`,
        `else`,
        `  echo "→ projects/${repo.path} already exists, skipping clone"`,
        `fi`,
      );
      // Per-repo git identity override: set user.name/email inside
      // the cloned repo, so commits from THIS repo go out under the
      // override identity. Idempotent — git config overwrites the
      // value each run, no duplicate accumulation. Falls outside the
      // `if [ ! -d ... ]` clone-guard so an explicit yml update of
      // gitUser also takes effect on re-apply against an existing
      // clone — but guarded on the clone actually being present, so a
      // soft-failed clone above doesn't make `git -C` abort post-create.
      if (repo.gitUser) {
        const safeName = repo.gitUser.name.replace(/"/g, '\\"');
        const safeEmail = repo.gitUser.email.replace(/"/g, '\\"');
        lines.push(
          `if [ -d "projects/${repo.path}/.git" ]; then`,
          `  git -C "projects/${repo.path}" config user.name "${safeName}"`,
          `  git -C "projects/${repo.path}" config user.email "${safeEmail}"`,
          `fi`,
        );
      }
      lines.push(`run_post_clone "projects/${repo.path}"`);
    }
  }

  // Last, so a script sees the clones and what the post-clone hooks made of
  // them, and after the refresh hooks, so it speaks for the tool version the
  // builder is about to use.
  const briefingDir = `/workspaces/${opts.name}/${FEATURE_BRIEFING_DIR}`;
  lines.push(
    '',
    '# Per-feature briefing hooks (ADR 0074): a feature may drop a script into',
    '# /usr/local/share/monoceros/briefing.d/ that prints what the agent should',
    '# know about it. Kept in the workspace, where `apply` and every later',
    '# briefing write put it into .monoceros/conventions.md. A failing script',
    '# leaves nothing behind and only warns.',
    `mkdir -p "${briefingDir}"`,
    `rm -f "${briefingDir}"/*.md 2>/dev/null || true`,
    'for hook in /usr/local/share/monoceros/briefing.d/*.sh; do',
    '  [ -f "$hook" ] || continue',
    `  out="${briefingDir}/$(basename "$hook" .sh).md"`,
    '  bash "$hook" >"$out.tmp" && mv "$out.tmp" "$out" ||',
    '    { rm -f "$out.tmp"; echo "  ! The briefing hook of the $(basename "$hook" .sh) feature failed, so its rules are missing from .monoceros/conventions.md." >&2; }',
    'done',
  );

  return lines.join('\n') + '\n';
}

export async function writePostCreateScript(
  devcontainerDir: string,
  opts: CreateOptions,
): Promise<void> {
  const dest = path.join(devcontainerDir, 'post-create.sh');
  await fs.writeFile(dest, buildPostCreateScript(opts));
  await fs.chmod(dest, 0o755);
}

/**
 * Write `content` to `filePath` only when it differs from what's already
 * on disk; returns whether it actually wrote.
 *
 * Matters for the devcontainer config files (`devcontainer.json`,
 * `compose.yaml`): VS Code's Dev Containers extension watches them and
 * raises a "configuration changed — Rebuild?" prompt on every file
 * change. An unconditional `writeFile` on each `apply` updates their
 * mtime even when the generated content is byte-identical, so a repeat
 * `apply` (or one that changed something unrelated) would keep
 * triggering that prompt. Skipping the no-op write makes `apply`
 * idempotent at the filesystem level and keeps VS Code quiet.
 */
export async function writeIfChanged(
  filePath: string,
  content: string,
): Promise<boolean> {
  try {
    if ((await fs.readFile(filePath, 'utf8')) === content) return false;
  } catch {
    // Missing or unreadable — fall through and write it.
  }
  await fs.writeFile(filePath, content);
  return true;
}

/**
 * Materialize the full devcontainer scaffold for `opts` into
 * `targetDir`. Idempotent overwrite — re-running with different opts
 * produces the new scaffold and overwrites any older files.
 *
 * Writes:
 *   - `.devcontainer/devcontainer.json`
 *   - `.devcontainer/post-create.sh`
 *   - `.devcontainer/compose.yaml` (only when services are configured)
 *   - `.monoceros/.gitignore`
 *   - `projects/.gitkeep`
 *   - `<name>.code-workspace`
 *   - `.vscode/settings.json` (root-folder Explorer denoise)
 *
 * Does NOT write `README.md` — the README is a once-only stub that
 * `runCreate` produces but `runApplyFromYml` should leave alone (the
 * builder may have edited it).
 *
 * Caller is responsible for `validateOptions(opts)` and
 * `normalizeOptions(opts)`; this function trusts the input.
 */
export async function writeScaffold(
  opts: CreateOptions,
  targetDir: string,
  scaffoldOpts: { dockerMode?: DockerMode } = {},
): Promise<void> {
  const dockerMode: DockerMode = scaffoldOpts.dockerMode ?? 'rootful';
  const devcontainerDir = path.join(targetDir, '.devcontainer');
  const monocerosDir = path.join(targetDir, '.monoceros');
  const projectsDir = path.join(targetDir, 'projects');
  const homeDir = path.join(targetDir, 'home');
  await fs.mkdir(devcontainerDir, { recursive: true });
  await fs.mkdir(monocerosDir, { recursive: true });
  await fs.mkdir(projectsDir, { recursive: true });
  await fs.mkdir(homeDir, { recursive: true });
  if (needsCompose(opts)) {
    // No `data/<svc>/` pre-create: service data lives in a docker volume
    // (ADR 0036), so there is no host path to own. A `data/` left over
    // from a pre-0036 container stays untouched — apply moves its content
    // into the volume once (migrateServiceDataVolumes).
    //
    // Pre-create host source dirs for the OTHER (non-`data`) service bind
    // mounts, so docker doesn't auto-mkdir a missing source as root and
    // crash the service (e.g. Keycloak's theme dir on a brand-new app).
    // Repo-backed sources are skipped — the clone provides them.
    for (const dir of serviceVolumeHostDirs(opts.services, opts.repos)) {
      await fs.mkdir(path.join(targetDir, dir), { recursive: true });
    }
  }

  await writeServiceTools(opts.services, monocerosDir);

  // Container-root `.gitignore`. Excludes the directories that hold
  // builder-private or container-runtime state and the Monoceros-
  // generated AI-tool briefing files:
  //   - `home/`        — logins, sessions, secrets baked into tool
  //                      config files
  //   - `.monoceros/`  — git-credentials captured from the host
  //                      credential helper, machine-local gitconfig,
  //                      generated commands.md briefing reference
  //   - `data/`        — DB data the compose services write at
  //                      runtime (postgres/mysql/redis), often big,
  //                      always container-specific
  //   - `AGENTS.md`    — generated AI-tool briefing (see ADR 0014);
  //                      Monoceros owns it, rewritten on every apply
  //   - `CLAUDE.md`    — import stub pointing at AGENTS.md
  // Inside `projects/<repo>/` builders have their own `.git` and
  // any wrapping git operation should be at that level, not at the
  // container root — but a stray `git init` at the root is exactly
  // the accident this .gitignore protects against.
  const containerGitignore = path.join(targetDir, '.gitignore');
  await fs.writeFile(
    containerGitignore,
    '/home/\n/.monoceros/\n/data/\n/AGENTS.md\n/CLAUDE.md\n',
  );

  // `.gitkeep` so `projects/` survives a fresh git clone before any
  // sub-project has been added.
  const gitkeep = path.join(projectsDir, '.gitkeep');
  if (!existsSync(gitkeep)) {
    await fs.writeFile(gitkeep, '');
  }

  // `.monoceros/.gitignore` keeps per-builder runtime state out of any
  // wrapping git repo. Always overwrite — content is fixed.
  await fs.writeFile(
    path.join(monocerosDir, '.gitignore'),
    'git-credentials*\ngitconfig\nglobal-gitignore\n',
  );

  // Container-global gitignore wired as git's `core.excludesFile` in
  // post-create. It excludes the per-app launch-config dir
  // (`projects/<app>/.monoceros/`) from EVERY repo in the container by
  // default, so it doesn't pollute the builder's app repo. Opting into
  // versioning is per app via the app's own `.gitignore`
  // (`.monoceros/*` + `!.monoceros/launch.json`, or `!.monoceros/`).
  //
  // A tool that writes build output into the repo it analyses gets its
  // directory listed here too, for the same reason and with a sharper edge:
  // the alternative is a commit in someone's project. graphify writes
  // `graphify-out/` (graph.json, the report, the HTML view, a cache) next to
  // the code, and an agent that reads the briefing will helpfully add that
  // line to the project's own `.gitignore` - which is exactly the commit the
  // builder did not ask for. Listing it here keeps the working tree clean
  // without touching a tracked file. It cannot move instead: the output
  // directory is configurable via `GRAPHIFY_OUT`, but graphify's skill hard-
  // codes the literal path in 155 places, so the CLI and the skill that
  // drives it would write to different directories.
  await fs.writeFile(
    path.join(monocerosDir, 'global-gitignore'),
    globalGitignoreContent(opts.features),
  );

  const devcontainerJson = buildDevcontainerJson(opts, dockerMode);
  await writeIfChanged(
    path.join(devcontainerDir, 'devcontainer.json'),
    JSON.stringify(devcontainerJson, null, 2) + '\n',
  );

  // Copy any Monoceros-owned features that the workbench has on disk
  // into `<devcontainerDir>/features/<name>/`. The devcontainer.json
  // references them via the relative path `./features/<name>` — the
  // devcontainer-cli accepts relative paths from the `.devcontainer/`
  // directory but rejects absolute filesystem paths to local features.
  //
  // We always rebuild the whole `features/` directory: drop the old
  // copy and recreate from current sources, so a feature that was
  // removed from the yml doesn't linger as stale on-disk content that
  // devcontainer-cli would still see.
  const featuresDir = path.join(devcontainerDir, 'features');
  if (existsSync(featuresDir)) {
    await fs.rm(featuresDir, { recursive: true, force: true });
  }
  const resolvedFeatures = resolveFeatures(opts);
  for (const f of resolvedFeatures) {
    if (!f.localSourceDir || !f.localName) continue;
    const dest = path.join(featuresDir, f.localName);
    await fs.mkdir(dest, { recursive: true });
    // Copy the install.sh; write a freshly generated devcontainer-feature.json
    // from the descriptor (the source dir holds component.yml, not a manifest
    // — ADR 0020). Other support files (if any) ride along.
    const entries = await fs.readdir(f.localSourceDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      if (
        entry.name === 'component.yml' ||
        entry.name === 'devcontainer-feature.json'
      ) {
        continue;
      }
      await fs.cp(
        path.join(f.localSourceDir, entry.name),
        path.join(dest, entry.name),
      );
    }
    if (f.generatedManifest) {
      await fs.writeFile(
        path.join(dest, 'devcontainer-feature.json'),
        JSON.stringify(f.generatedManifest, null, 2) + '\n',
      );
    }
  }

  // Pre-create persistent home entries so docker doesn't auto-mkdir
  // them as root at container start. We only ensure existence; any
  // existing content survives, which is the whole point — apply
  // never touches `home/<sub>` once it's there. Directories get
  // mkdir; files get an empty touch (only when missing — already-
  // populated files like a complete .claude.json must not be
  // truncated on re-apply).
  const persistentHomeDirs = [
    ...resolvedFeatures.flatMap((f) => f.persistentHomePaths),
    ...languagePersistentHomePaths(opts.languages),
  ];
  const persistentHomeFiles = [
    ...BASE_PERSISTENT_HOME_FILES,
    ...resolvedFeatures.flatMap((f) => f.persistentHomeFiles),
  ];
  for (const sub of persistentHomeDirs) {
    await fs.mkdir(path.join(homeDir, sub), { recursive: true });
  }
  for (const entry of persistentHomeFiles) {
    const filePath = path.join(homeDir, entry.path);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    if (!existsSync(filePath)) {
      // Seed with the initial content (defaults to empty). For JSON
      // configs this should be at least `{}` so the tool doesn't choke
      // on an unparseable empty file.
      await fs.writeFile(filePath, entry.initialContent);
    }
  }

  // Claude Code's default permission mode, derived from the claude-code
  // feature's `permissionMode` yml option (default `bypass`). Written here
  // at apply (merged into home/.claude/settings.json) rather than baked into
  // the feature layer, so a yml change takes effect on the next apply and is
  // not frozen by the image cache. No-op without the claude-code feature.
  await writeClaudePermissionMode(targetDir, opts.name, opts.features);

  // OpenCode's global config (model + provider key + AGENTS.md/commands
  // instructions), derived from the opencode feature's yml options. Same
  // apply-time-merge rationale as the claude write above. No-op without
  // the opencode feature.
  await writeOpencodeConfig(targetDir, opts.name, opts.features, opts.services);

  // Copilot CLI's default permission mode and the trusted workspace folder,
  // merged into the persistent `~/.copilot/`. Same apply-time rationale. No-op
  // without the copilot feature.
  await writeCopilotSettings(targetDir, opts.name, opts.features);

  // Skills a feature's package wrote itself (ADR 0073) outlive the feature in
  // the persistent skills directories: take out those whose feature left the
  // yml (ADR 0074). Before the writers below, which put their own back.
  await writeFeatureSkillsCleanup(targetDir, opts.name, opts);

  // The agent-roles feature's roles, skills and permission layer, into the
  // persistent trees of every coding agent present, plus the plans folder and
  // the guard in the workspace. Same apply-time rationale. Runs after the
  // OpenCode config write, because it merges the role variants into that file.
  // Without the feature it only cleans up what an earlier apply left.
  await writeAgentRoles(targetDir, opts.name, opts);

  // The discovery-atlassian feature's skills, into the same persistent trees
  // of every coding agent present (ADR 0068). Without the feature it only
  // removes what an earlier apply wrote.
  await writeDiscovery(targetDir, opts.name, opts);

  // The `mcpServers:` block's servers, merged into each present agent's own
  // config (ADR 0045). Merge and not write: those files belong to the agents.
  // Runs after the agent-config writers above so it sees what they wrote.
  await writeMcpRegistrations(
    targetDir,
    opts.features,
    opts.mcpServers ?? [],
    opts.name,
  );

  await writePostCreateScript(devcontainerDir, opts);

  const composePath = path.join(devcontainerDir, 'compose.yaml');
  if (needsCompose(opts)) {
    await writeIfChanged(composePath, buildComposeYaml(opts, dockerMode));
  } else if (existsSync(composePath)) {
    // Services dropped from the yml — clean up the now-stale file so a
    // later `monoceros start` doesn't pick it up.
    await fs.rm(composePath);
  }

  // `.code-workspace` is a builder artifact, not a pure generator
  // output — VS Code lets people drop local folders, settings,
  // extensions etc. into it. Read what's there, merge with what the
  // generator produces, write back. See mergeCodeWorkspace for the
  // exact rules.
  const workspacePath = path.join(targetDir, `${opts.name}.code-workspace`);
  let existingWorkspace: unknown;
  try {
    const raw = await fs.readFile(workspacePath, 'utf8');
    existingWorkspace = JSON.parse(raw);
  } catch {
    // ENOENT (first apply) or parse error — fall through to the
    // generator output. mergeCodeWorkspace handles both via the
    // null-existing branch.
    existingWorkspace = undefined;
  }
  const generated = buildCodeWorkspaceJson(opts);
  const merged = mergeCodeWorkspace(existingWorkspace, generated);
  await fs.writeFile(workspacePath, JSON.stringify(merged, null, 2) + '\n');

  // Folder-scoped settings for the workspace-root (`.`) folder: the
  // `files.exclude` denoise that hides the scaffold and leaves only
  // `home/`, `logs/`, `AGENTS.md`, `CLAUDE.md` visible. Folder-scoped
  // (not in the `.code-workspace`) so it doesn't bleed into the project
  // repo roots — see ADR 0016. Merge so a builder's own settings here
  // survive a re-apply.
  const vscodeDir = path.join(targetDir, '.vscode');
  const settingsPath = path.join(vscodeDir, 'settings.json');
  let existingSettings: unknown;
  try {
    existingSettings = JSON.parse(await fs.readFile(settingsPath, 'utf8'));
  } catch {
    existingSettings = undefined;
  }
  await fs.mkdir(vscodeDir, { recursive: true });
  await fs.writeFile(
    settingsPath,
    JSON.stringify(mergeVscodeSettings(existingSettings), null, 2) + '\n',
  );
}

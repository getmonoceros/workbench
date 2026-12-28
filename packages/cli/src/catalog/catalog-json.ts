import type { CatalogComponent } from './load.js';
import type { OptionSpec } from './descriptor.js';
import type { AgentRolesConfig, PluginEntry } from '../config/schema.js';
import { templateSource } from './template-repository.js';
import type { TemplateRepository } from './template-repository.js';

/**
 * Public, machine-readable projection of the component catalog — the
 * shape published as `getmonoceros.build/catalog.json` and consumed by
 * the claude.ai workbench skill to suggest correct `monoceros init
 * --with-* / add-*` commands.
 *
 * This is a deliberate *projection*, not a dump of the descriptors. It
 * carries only what a command-suggesting consumer needs: the selector
 * name, the human labels, the builder-visible options/versions/presets,
 * and the setup a component does not work without - `usageNotes` plus a
 * service's commented `volumes:`/`env:` scaffolds. Those scaffolds are the
 * whole configuration surface of a service like Caddy, whose keys live in
 * the builder's own config file and can never be `options`, so a consumer
 * that saw only `options: []` would report it as needing nothing.
 * Internal implementation details (the upstream OCI feature ref, the
 * service image, healthchecks, `connectionEnv` templates, persistent-home
 * paths, VS Code extensions, and `silent` options like a floating feature
 * version) are intentionally left out - they are not part of the command
 * surface and should not leak into a public API. So is `briefing`: it is
 * written at the in-container agent, ships in AGENTS.md, and would
 * multiply the file's size.
 *
 * Pure function, no I/O. The caller loads the descriptor catalog and the
 * CLI version and passes them in.
 */

export interface CatalogJsonOption {
  key: string;
  type: 'string' | 'boolean' | 'number';
  /** What a yml without the option means. */
  default?: string | boolean | number;
  /** What a new entry gets instead, when it differs from `default`. */
  initial?: string | boolean | number;
  description?: string;
  /** `yml` (visible/editable in the profile) or `env` (seeded into `<name>.env`). */
  surface: 'yml' | 'env';
  proposals?: string[];
}

interface CatalogJsonBase {
  /** CLI/yml selector, e.g. `node`, `postgres`, `claude`. */
  name: string;
  /**
   * Set on a component read from the builder's `<MONOCEROS_HOME>/templates/`
   * (ADR 0063). Absent on shipped ones, so the published file never has it.
   */
  local?: true;
  /**
   * Set with `local`: `team` when the file is committed in the team
   * repository the templates folder is a clone of, `personal` when it exists
   * on this machine only (#146).
   */
  source?: 'team' | 'personal';
  displayName: string;
  description: string;
  documentationURL?: string;
  options: CatalogJsonOption[];
  /**
   * Builder-facing setup notes, the same lines `init` writes above the
   * component's block. Absent when the descriptor has none.
   */
  usageNotes?: string[];
}

export interface CatalogJsonLanguage extends CatalogJsonBase {
  /** Version shown inline in the generated yml, when the descriptor pins one. */
  defaultVersion?: string;
  /** Versions the upstream feature accepts (docs/UX only). */
  versions?: string[];
}

export interface CatalogJsonService extends CatalogJsonBase {
  /** Descriptor version (#139); a workbench's `ref` names it as `<name>@<version>`. */
  version: number;
  defaultPort?: number;
  /**
   * Bind-mounts the generated yml carries COMMENTED, for the builder to
   * uncomment and edit (Keycloak's realm.json, Caddy's config directory).
   * Not active volumes: the catalog cannot know the repo path.
   */
  exampleVolumes?: string[];
  /**
   * Env keys the generated yml carries COMMENTED, same idea: the keys are
   * real, but only the builder's own config file names them (Caddy's
   * `{$VAR}` substitutions), so they cannot be `options`.
   */
  exampleEnv?: Record<string, string>;
}

export interface CatalogJsonFeature extends CatalogJsonBase {
  /** Preset keys, each selectable as `<name>/<preset>` (e.g. `atlassian/twg`). */
  presets: string[];
}

export interface CatalogJsonMcpServer extends CatalogJsonBase {
  /**
   * `stdio` runs in the container, `http`/`sse` reach a remote endpoint.
   * Carried because it is the one thing a builder should weigh before
   * adding a connector: only stdio stays behind the container boundary.
   * The command / url itself stays internal, like a service's image.
   */
  transport: 'stdio' | 'http' | 'sse';
  /**
   * Present when the server authenticates interactively. Carried for the same
   * reason as `transport`: it changes what a builder has to have ready before
   * adding the connector, from a key to a browser sign-in inside the container.
   */
  auth?: 'oauth';
}

/** A feature as a workbench template carries it. */
export interface CatalogJsonTemplateFeature {
  /** Selector name (`claude`), or the OCI ref when the catalog does not know it. */
  name: string;
  /** Literal option values only; a `${VAR}` value is a credential and stays out. */
  options?: Record<string, string | number | boolean>;
  plugins?: PluginEntry[];
  /** The agent-roles feature's per-role, per-agent models (ADR 0067). */
  roles?: AgentRolesConfig;
}

/**
 * A repository a workbench template clones. The git identity under `git.user`
 * stays out: it is personal data and no `--with-*` flag sets it.
 */
export interface CatalogJsonTemplateRepo {
  url: string;
  /** Folder under `projects/` when the template sets one. */
  path?: string;
  provider?: 'github' | 'gitlab' | 'bitbucket';
}

/**
 * A workbench template (ADR 0057) and what it already brings, so a consumer
 * can check a requirement against it and propose only the `--with-*` flags
 * still missing on top.
 */
export interface CatalogJsonTemplate {
  name: string;
  /** Read from the builder's `<MONOCEROS_HOME>/templates/workbenches/`. */
  local?: true;
  /** Set with `local`, as on a component. */
  source?: 'team' | 'personal';
  /** The template's first comment paragraph without a placeholder in it. */
  description?: string;
  /** As written in the yml: `node`, `node:24`. */
  languages: string[];
  /**
   * `<descriptor>@<version>` for a service with a `ref` (#139), so a renamed
   * instance still reads as what it is; the yml name for one written by hand.
   */
  services: string[];
  features: CatalogJsonTemplateFeature[];
  mcpServers: string[];
  repos: CatalogJsonTemplateRepo[];
  /** `routing.ports` as numbers, in order; the first is the default route. */
  ports: number[];
  aptPackages: string[];
  installUrls: string[];
}

export interface CatalogJson {
  /**
   * Bumped when this projection's shape changes incompatibly. Added fields
   * are additive and do not bump it: a consumer that does not know
   * `usageNotes` reads the file exactly as before.
   */
  schemaVersion: number;
  /** The CLI version this snapshot was generated from. */
  cliVersion: string;
  /**
   * The team repository the builder's templates folder is a clone of, as an
   * HTTPS URL without credentials (#146). Absent without one, and always in
   * the published file.
   */
  templateRepository?: string;
  languages: CatalogJsonLanguage[];
  services: CatalogJsonService[];
  features: CatalogJsonFeature[];
  /** MCP servers, added additively in CLI 1.52 — may be absent in older snapshots. */
  mcpServers: CatalogJsonMcpServer[];
  /** Workbench templates, added additively in CLI 1.72. */
  templates: CatalogJsonTemplate[];
}

/** Current shape version of the published `catalog.json`. */
export const CATALOG_JSON_SCHEMA_VERSION = 1;

/**
 * Project a builder-visible option. Returns `null` for `silent` options
 * so they never reach the public catalog.
 */
function projectOption(
  key: string,
  spec: OptionSpec,
): CatalogJsonOption | null {
  if (spec.surface === 'silent') return null;
  const out: CatalogJsonOption = {
    key,
    type: spec.type,
    surface: spec.surface,
  };
  if (spec.default !== undefined) out.default = spec.default;
  if (spec.initial !== undefined) out.initial = spec.initial;
  if (spec.description !== undefined) out.description = spec.description;
  if (spec.proposals !== undefined) out.proposals = spec.proposals;
  return out;
}

/** Builder-visible options for a descriptor, sorted by key for stable output. */
function projectOptions(
  options: Record<string, OptionSpec>,
): CatalogJsonOption[] {
  return Object.entries(options)
    .map(([key, spec]) => projectOption(key, spec))
    .filter((o): o is CatalogJsonOption => o !== null)
    .sort((a, b) => a.key.localeCompare(b.key));
}

function byName<T extends { name: string }>(a: T, b: T): number {
  return a.name.localeCompare(b.name);
}

/**
 * Build the public catalog projection from the loaded descriptor catalog.
 * Output is deterministic (every list sorted by name/key) so the
 * generated `catalog.json` only changes when the catalog actually does.
 */
export function buildCatalogJson(
  catalog: Map<string, CatalogComponent>,
  cliVersion: string,
  templates: readonly CatalogJsonTemplate[] = [],
  repository?: TemplateRepository,
): CatalogJson {
  const languages: CatalogJsonLanguage[] = [];
  const services: CatalogJsonService[] = [];
  const features: CatalogJsonFeature[] = [];
  const mcpServers: CatalogJsonMcpServer[] = [];

  for (const { descriptor: d, local, sourcePath } of catalog.values()) {
    const base: CatalogJsonBase = {
      name: d.name ?? d.id,
      ...(local
        ? { local, source: templateSource(sourcePath, repository) }
        : {}),
      displayName: d.displayName,
      description: d.description,
      options: projectOptions(d.options),
    };
    if (d.documentationURL !== undefined) {
      base.documentationURL = d.documentationURL;
    }
    if (d.usageNotes.length > 0) base.usageNotes = [...d.usageNotes];

    if (d.category === 'language' && d.language) {
      const lang: CatalogJsonLanguage = { ...base };
      if (d.language.defaultVersion !== undefined) {
        lang.defaultVersion = d.language.defaultVersion;
      }
      if (d.language.versions !== undefined) {
        lang.versions = d.language.versions;
      }
      languages.push(lang);
    } else if (d.category === 'service' && d.service) {
      const svc: CatalogJsonService = { ...base, version: d.version };
      if (d.service.defaultPort !== undefined) {
        svc.defaultPort = d.service.defaultPort;
      }
      if (d.service.exampleVolumes !== undefined) {
        svc.exampleVolumes = [...d.service.exampleVolumes];
      }
      if (d.service.exampleEnv !== undefined) {
        svc.exampleEnv = { ...d.service.exampleEnv };
      }
      services.push(svc);
    } else if (d.category === 'feature') {
      features.push({ ...base, presets: Object.keys(d.presets ?? {}).sort() });
    } else if (d.category === 'mcp-server' && d.mcpServer) {
      const server: CatalogJsonMcpServer = {
        ...base,
        transport: d.mcpServer.transport,
      };
      if (d.mcpServer.auth !== undefined) server.auth = d.mcpServer.auth;
      mcpServers.push(server);
    }
  }

  return {
    schemaVersion: CATALOG_JSON_SCHEMA_VERSION,
    cliVersion,
    ...(repository?.url ? { templateRepository: repository.url } : {}),
    languages: languages.sort(byName),
    services: services.sort(byName),
    features: features.sort(byName),
    mcpServers: mcpServers.sort(byName),
    templates: [...templates].sort(byName),
  };
}

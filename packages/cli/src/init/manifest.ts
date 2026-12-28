import { loadDescriptorCatalogSync } from '../catalog/load-sync.js';
import { matchMonocerosFeature } from '../util/ref.js';

/**
 * Derives the feature-manifest summary init's yml-generator surfaces as inline
 * guidance straight from the unified component descriptor (ADR 0020) — the
 * single source of truth. There is no devcontainer-feature.json to read: that
 * file is a build artifact generated from the same descriptor.
 *
 * The fields init's generator wants:
 *
 *   - `name` / `description` — the feature's displayName / prose. The
 *     generator builds the header comment block from these.
 *   - `documentationURL` — emitted as a "See <url>…" line when it's a real
 *     URL. Empty / missing / literal "tbd" → line omitted.
 *   - `optionHints` — option keys marked `surface: env` (credentials/config
 *     the builder fills in); rendered as `${VAR}` placeholders.
 *   - `optionDescriptions` / `optionNames` / `optionTypes` / `optionDefaults`
 *     — per-option metadata for the "Options: …" summary, completion, and the
 *     briefing's `whenOption` resolution.
 *   - `usageNotes` — free-text per-feature paragraphs.
 *   - `briefing` — the AGENTS.md lines.
 *
 * Only Monoceros-owned refs
 * (`ghcr.io/getmonoceros/monoceros-features/<name>:<tag>`) resolve — for
 * third-party features we have no descriptor, so the fallback is "no hints",
 * which is right: we don't speculate about other people's feature options.
 * Unknown ref → `undefined` and init renders without hints. Never throws.
 */

export interface FeatureManifestSummary {
  /** `name` field — short product/tagline. Empty string when unset. */
  name: string;
  /** `description` field — multi-sentence prose. Empty string when unset. */
  description: string;
  /**
   * `documentationURL` — only set when it's a real URL. `tbd` / empty / unset
   * → undefined. The provider's own page: read by the catalog and the website,
   * no longer written into the yml header (see `docsSlug`).
   */
  documentationURL: string | undefined;
  /**
   * The feature's yml selector, which is also the slug of its page under
   * getmonoceros.build/docs/features/. Empty only in the hand-built summaries
   * of tests; a real one always comes from a catalog descriptor, because a
   * third-party ref yields no summary at all.
   */
  docsSlug: string;
  /** Names of options to render as commented hints in the init output. */
  optionHints: string[];
  /**
   * The sub-tool toggles a hint is used under, for a hint that only gated
   * `workspaceEnv` blocks read (atlassian's `rovodevToken` → `['rovodev']`).
   * A hint missing here is needed whatever the toggles say.
   */
  optionHintGates?: Record<string, string[]>;
  /** `description` from each option, keyed by name. */
  optionDescriptions: Record<string, string>;
  /** ALL option keys, in declaration order (used by completion). */
  optionNames: string[];
  /** `type` from each option, keyed by name (used by completion). */
  optionTypes: Record<string, 'string' | 'boolean'>;
  /** `default` from each option, keyed by name (used by briefing whenOption). */
  optionDefaults: Record<string, string | boolean>;
  /**
   * What a yml entry without the option means, for the options a new entry
   * gets another value for (`initial` in the descriptor).
   */
  optionsMeantByAbsence?: Record<string, string | boolean | number>;
  /** Free-text per-feature notes rendered above the `- ref:` line. */
  usageNotes: string[];
  /** Optional briefing block for `AGENTS.md`. */
  briefing?: FeatureBriefing;
  /**
   * Example plugin marketplace for the commented `plugins:` scaffold, from
   * the descriptor. Only set for a feature whose agent reads plugins.
   */
  examplePlugin?: { url: string; enable: readonly string[] };
  /**
   * In-container CLI that manages this agent's plugins. Set only for a
   * feature that can host them, so it doubles as the "`plugins:` is allowed
   * here" answer.
   */
  pluginCli?: string;
}

export interface FeatureBriefing {
  /** Ordered list of bullet-style lines emitted as installed-tool entries. */
  lines: FeatureBriefingLine[];
}

export interface FeatureBriefingLine {
  /** Markdown text for the bullet, without the leading `- `. */
  text: string;
  /**
   * If set, the line is only emitted when the named feature option resolves
   * truthy (after merging user options over defaults). If unset, always.
   */
  whenOption?: string;
}

/**
 * Resolve a Monoceros feature ref to its manifest summary, derived from the
 * descriptor. `componentsRoot` overrides the descriptor root (tests / a fake
 * workbench); defaults to the resolved checkout-or-bundle root.
 */
export function loadFeatureManifestSummary(
  ref: string,
  componentsRoot?: string,
): FeatureManifestSummary | undefined {
  const match = matchMonocerosFeature(ref);
  if (!match) return undefined;
  let descriptor;
  try {
    descriptor = loadDescriptorCatalogSync(componentsRoot).get(
      match.name,
    )?.descriptor;
  } catch {
    return undefined;
  }
  if (!descriptor || descriptor.category !== 'feature') return undefined;

  const optionHints: string[] = [];
  const optionDescriptions: Record<string, string> = {};
  const optionTypes: Record<string, 'string' | 'boolean'> = {};
  const optionDefaults: Record<string, string | boolean> = {};
  const optionNames: string[] = [];
  const optionsMeantByAbsence: Record<string, string | boolean | number> = {};
  for (const [key, spec] of Object.entries(descriptor.options)) {
    optionNames.push(key);
    // `surface: env` options are the credential/config hints (the old
    // optionHints), rendered as `${VAR}` placeholders.
    if (spec.surface === 'env') optionHints.push(key);
    if (spec.description !== undefined && spec.description.length > 0) {
      optionDescriptions[key] = spec.description;
    }
    optionTypes[key] = spec.type === 'boolean' ? 'boolean' : 'string';
    if (typeof spec.default === 'string' || typeof spec.default === 'boolean') {
      optionDefaults[key] = spec.default;
    }
    if (spec.initial !== undefined && spec.default !== undefined) {
      optionsMeantByAbsence[key] = spec.default;
    }
  }

  // A hint that only gated workspaceEnv blocks read is dead weight while all
  // of its toggles are off: `atlassian/twg` never reads the Rovo Dev token.
  // One ungated reference makes it always needed.
  const optionHintGates: Record<string, string[]> = {};
  const ungated = new Set<string>();
  for (const block of descriptor.feature?.workspaceEnv ?? []) {
    for (const template of Object.values(block.vars)) {
      for (const m of template.matchAll(/\$\{([A-Za-z0-9_]+)\}/g)) {
        const key = m[1]!;
        if (!optionHints.includes(key)) continue;
        if (block.whenOption === undefined) {
          ungated.add(key);
          continue;
        }
        const gates = (optionHintGates[key] ??= []);
        if (!gates.includes(block.whenOption)) gates.push(block.whenOption);
      }
    }
  }
  for (const key of ungated) delete optionHintGates[key];

  const rawUrl = descriptor.documentationURL?.trim() ?? '';
  const documentationURL =
    rawUrl.length > 0 && rawUrl.toLowerCase() !== 'tbd' ? rawUrl : undefined;

  const briefing: FeatureBriefing | undefined =
    descriptor.briefing.length > 0
      ? {
          lines: descriptor.briefing.map((l) => ({
            text: l.text,
            ...(l.whenOption !== undefined ? { whenOption: l.whenOption } : {}),
          })),
        }
      : undefined;

  return {
    name: descriptor.displayName,
    description: descriptor.description,
    documentationURL,
    // The selector, not the id: `claude-code` publishes as `claude`, and the
    // docs page follows the name a builder types. A preset (`atlassian/twg`)
    // resolves to its base feature here, which is also where its page is.
    docsSlug: descriptor.name ?? descriptor.id,
    optionHints,
    optionHintGates,
    optionDescriptions,
    optionNames,
    optionTypes,
    optionDefaults,
    optionsMeantByAbsence,
    usageNotes: descriptor.usageNotes,
    ...(briefing ? { briefing } : {}),
    ...(descriptor.feature?.examplePlugin
      ? { examplePlugin: descriptor.feature.examplePlugin }
      : {}),
    ...(descriptor.feature?.pluginCli
      ? { pluginCli: descriptor.feature.pluginCli }
      : {}),
  };
}

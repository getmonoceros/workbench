import { loadDescriptorCatalogSync } from '../catalog/load-sync.js';
import type { FeatureBlock } from '../catalog/descriptor.js';
import {
  BUILTIN_LANGUAGES,
  builtinLanguageVersion,
  LANGUAGE_CATALOG,
  compareRuntimeVersions,
  parseLanguageSpec,
} from '../create/catalog.js';
import { matchMonocerosFeature } from '../util/ref.js';

/**
 * A feature's `requires` (ADR 0070), checked by `apply` for every feature in
 * the yml before anything is built. A feature that does not fit would install
 * half and fail later, inside the container, where the cause is hard to see;
 * here the abort names the feature, the condition and the fix.
 */

export interface RequirementInput {
  name: string;
  /** Feature refs of the yml. */
  features: readonly string[];
  /** The yml's language specs (`node:24`, `python`). */
  languages: readonly string[];
  runtimeVersion?: string;
  /**
   * Set when `MONOCEROS_BASE_IMAGE_OVERRIDE` replaces the pinned image: the
   * pin then says nothing about the image that runs, so the runtime minimum
   * is not checked.
   */
  runtimeOverride?: string;
  /** Injected in tests; defaults to the feature's catalog descriptor. */
  requiresOf?: (feature: string) => FeatureBlock['requires'];
}

function catalogRequires(feature: string): FeatureBlock['requires'] {
  try {
    const c = loadDescriptorCatalogSync().get(feature);
    return c?.category === 'feature'
      ? c.descriptor.feature?.requires
      : undefined;
  } catch {
    return undefined;
  }
}

/** Every unmet requirement, as one message each. Empty when all fit. */
export function unmetFeatureRequirements(input: RequirementInput): string[] {
  const requiresOf = input.requiresOf ?? catalogRequires;
  const out: string[] = [];
  for (const ref of input.features) {
    const feature = matchMonocerosFeature(ref)?.name;
    if (!feature) continue;
    const req = requiresOf(feature);
    if (!req) continue;
    if (
      req.runtime &&
      !input.runtimeOverride &&
      input.runtimeVersion &&
      compareRuntimeVersions(input.runtimeVersion, req.runtime) < 0
    ) {
      out.push(
        `The ${feature} feature needs runtime ${req.runtime} or newer, but this workbench pins ${input.runtimeVersion}. ` +
          `Run \`monoceros upgrade ${input.name}\`, then apply again.`,
      );
    }
    for (const [lang, range] of Object.entries(req.languages ?? {})) {
      const version = languageVersion(lang, input);
      if (version === null) {
        out.push(
          `The ${feature} feature needs ${lang} ${range}, but this workbench has no ${lang}. ` +
            `Add it with \`monoceros add-language ${input.name} ${lang}\`, then apply again.`,
        );
      } else if (version !== undefined && !satisfies(version, range)) {
        out.push(
          `The ${feature} feature needs ${lang} ${range}, but this workbench has ${lang}:${version}. ` +
            `Pin a version that fits with \`monoceros add-language ${input.name} ${lang}:<version>\`, then apply again.`,
        );
      }
    }
  }
  return out;
}

/**
 * The version of `lang` the workbench gets: the yml entry's, else the
 * runtime's own for a built-in language. `undefined` when it cannot be told
 * (`lts`, an entry without a version and no default), `null` when the
 * language is not there at all.
 */
function languageVersion(
  lang: string,
  input: RequirementInput,
): string | undefined | null {
  const entry = input.languages
    .map(parseLanguageSpec)
    .find((s) => s !== null && s.name === lang);
  const fallback =
    builtinLanguageVersion(
      lang,
      input.runtimeOverride ? undefined : input.runtimeVersion,
    ) ?? LANGUAGE_CATALOG[lang]?.defaultVersion;
  if (entry) return entry.version ?? fallback;
  return BUILTIN_LANGUAGES.has(lang) ? fallback : null;
}

/**
 * Whether `version` fits `range`, a space-separated list of comparators
 * (`>=22.22`, `<26`, `=22.1.0`). A version given only up to the major or
 * minor (`22`, `22.4`) stands for the newest release in it, because that is
 * what the language feature installs. Anything that is not a number
 * (`lts`, `latest`) is not checked here; the feature's install script checks
 * the real version.
 */
export function satisfies(version: string, range: string): boolean {
  if (!/^\d+(\.\d+){0,2}$/.test(version)) return true;
  const v = version.split('.').map(Number);
  while (v.length < 3) v.push(Number.MAX_SAFE_INTEGER);
  for (const comp of range.trim().split(/\s+/).filter(Boolean)) {
    const m = /^(>=|<=|>|<|=)?v?(\d+(?:\.\d+){0,2})$/.exec(comp);
    if (!m) return true;
    const want = m[2]!.split('.').map(Number);
    const op = m[1] ?? '=';
    // `=22` means any 22.x: only the parts it names are compared.
    const parts = op === '=' ? want.length : 3;
    while (want.length < 3) want.push(0);
    let cmp = 0;
    for (let i = 0; i < parts && cmp === 0; i++) {
      cmp = Math.sign(v[i]! - want[i]!);
    }
    const ok =
      op === '>='
        ? cmp >= 0
        : op === '>'
          ? cmp > 0
          : op === '<='
            ? cmp <= 0
            : op === '<'
              ? cmp < 0
              : cmp === 0;
    if (!ok) return false;
  }
  return true;
}

import { consola } from 'consola';
import { type Document, isSeq, YAMLSeq } from 'yaml';
import { promises as fs } from 'node:fs';
import {
  containerConfigPath,
  containerConfigsDir,
  containerEnvPath,
  globalEnvPath,
  monocerosHome as defaultMonocerosHome,
  prettyPath,
} from '../config/paths.js';
import { parseConfig, readConfig, stringifyConfig } from '../config/io.js';
import {
  renderWorkbenchTemplate,
  setTemplateOriginLine,
} from '../init/templates.js';
import {
  ensureEnvGitignored,
  ensureEnvVars,
  readEnvFile,
} from '../config/env-file.js';
import { loadDescriptorCatalog } from '../catalog/load.js';
import { serviceEnvSeeds } from '../create/service-env.js';
import {
  collectEnvPromptCandidates,
  collectMcpEnvPromptCandidates,
  promptAndWriteEnvValues,
  shouldPromptForEnv,
} from '../init/env-prompt.js';
import { loadFeatureManifestSummary } from '../init/manifest.js';
import {
  addAptPackagesToDoc,
  addInstalledAgentsToRoles,
  addInstallUrlToDoc,
  addPortsToDoc,
  relocateLeakedSectionComments,
} from '../modify/yml.js';
import { matchMonocerosFeature } from '../util/ref.js';
import type { SolutionConfig } from '../config/schema.js';
import { diffConfigs, type SyncConflict } from './diff.js';

/**
 * `monoceros sync <name> [<template>]` — bring an existing workbench's yml to the
 * state of a template, attribute by attribute (see `./diff.ts` for the rule).
 *
 * The template is the same kind `monoceros init --template` reads: a whole
 * workbench yml under `<MONOCEROS_HOME>/templates/workbenches/` (the builder's
 * own first, then the shipped set). Its two placeholders are filled with this
 * container's name and the runtime version before the compare, so the name is
 * never itself a difference.
 *
 * The template name is optional. When it is left out, the one the workbench
 * records (the `template:` line `init --template` wrote, or an earlier sync set)
 * is used; without that, sync stops and asks for the name. When it is given, it
 * wins over the recorded one and becomes the new recorded origin, so the next
 * `monoceros sync <name>` needs no name.
 *
 * Additions are always applied; they take nothing away. A conflict (both sides
 * set the same attribute to different values) is never resolved silently: the
 * caller decides, interactively or with `--prefer`.
 */

export interface SyncLogger {
  info: (message: string) => void;
  success: (message: string) => void;
  warn: (message: string) => void;
}

export interface SyncInput {
  /** Container name — resolves to `<home>/container-configs/<name>.yml`. */
  name: string;
  /**
   * Workbench-template name to bring the yml to. Optional: left out, the one the
   * workbench records is used; given, it wins and becomes the recorded origin.
   */
  template?: string;
  monocerosHome?: string;
  logger?: SyncLogger;
  /** Resolve every conflict this way, without asking. */
  prefer?: 'mine' | 'template';
  /** `--yes`: never prompt. Without `--prefer`, conflicts abort. */
  yes?: boolean;
  /** Force the conflict prompt on or off, bypassing the TTY check. Tests. */
  interactive?: boolean;
  /** Injected conflict resolver. Tests. */
  askConflict?: (conflict: SyncConflict) => Promise<'mine' | 'template'>;
  /** Force the prompt for new env values on or off, past the TTY check. Tests. */
  promptEnv?: boolean;
  /** Injected answer to that prompt. Tests. */
  askEnvValue?: (candidate: {
    envVar: string;
    feature: string;
    description: string;
  }) => Promise<string | undefined>;
  /** Override the shipped template dir. Tests. */
  templatesDir?: string;
}

export type SyncResult =
  | { status: 'no-change' }
  | { status: 'updated'; additions: number; conflicts: number };

/**
 * Thrown when the builder cancels a conflict prompt (Ctrl-C). It is raised while
 * resolving conflicts, before anything is written, so the yml stays exactly as
 * it was — a cancel never applies the additions or the conflicts not yet seen.
 */
export class SyncAbortedError extends Error {
  constructor() {
    super('Sync cancelled.');
    this.name = 'SyncAbortedError';
  }
}

function defaultLogger(): SyncLogger {
  return {
    info: (m) => consola.info(m),
    success: (m) => consola.success(m),
    warn: (m) => consola.warn(m),
  };
}

/**
 * Append a whole new entry to a top-level sequence section, creating the
 * section as a sequence when it does not exist yet. `doc.addIn` on a missing
 * key would guess the container type from the value and write a map instead of
 * a one-item list, so the sequence is ensured explicitly.
 */
function appendToSeq(doc: Document, key: string, value: unknown): void {
  const existing = doc.get(key, true);
  let seq: YAMLSeq;
  if (isSeq(existing)) {
    seq = existing;
  } else {
    seq = new YAMLSeq();
    doc.set(key, seq);
  }
  seq.add(doc.createNode(value));
}

/** `${VAR}` placeholders in a string, deduplicated. */
function envRefsIn(text: string): string[] {
  const out = new Set<string>();
  const re = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) out.add(m[1]!);
  return [...out];
}

/**
 * The config with the options spelled out that a feature entry leaves open and
 * a new entry would get another value for. A template that brings such a value
 * is then a conflict the builder decides, not an addition: an OpenCode entry
 * without a version means 1.x, and sync must not move it to 2.x unasked.
 */
function withImpliedOptions(config: SolutionConfig): SolutionConfig {
  if (!config.features) return config;
  return {
    ...config,
    features: config.features.map((feature) => {
      const implied = loadFeatureManifestSummary(
        feature.ref,
      )?.optionsMeantByAbsence;
      if (!implied || Object.keys(implied).length === 0) return feature;
      return { ...feature, options: { ...implied, ...feature.options } };
    }),
  };
}

export async function runSync(input: SyncInput): Promise<SyncResult> {
  const home = input.monocerosHome ?? defaultMonocerosHome();
  const logger = input.logger ?? defaultLogger();
  const ymlPath = containerConfigPath(input.name, home);

  // The target yml must exist — sync edits a workbench, it does not create one.
  let mineParsed;
  try {
    mineParsed = await readConfig(ymlPath);
  } catch {
    throw new Error(
      `No workbench config at ${prettyPath(ymlPath)}. Run \`monoceros init ${input.name}\` first, then sync.`,
    );
  }

  const { config: mine, doc } = mineParsed;

  // Which template to compare against: the one named on the command line, else
  // the one the workbench recorded. Neither present is a stop, not a guess.
  const template = input.template ?? mine.template;
  if (!template) {
    throw new Error(
      `No template given, and ${input.name} does not record one yet. ` +
        `Run \`monoceros sync ${input.name} <template>\` to name it once; ` +
        `sync remembers it, so later runs can be a bare \`monoceros sync ${input.name}\`. ` +
        `See the templates with \`monoceros list-components\`.`,
    );
  }
  // A named template that differs from the recorded one (or a first-time record)
  // is written back as the new origin, even when nothing else changed.
  const originNeedsWrite =
    input.template !== undefined && mine.template !== input.template;

  // The template, placeholders filled with this container's name/runtime.
  const templateText = await renderWorkbenchTemplate(template, input.name, {
    monocerosHome: home,
    runtimeVersion: mine.runtimeVersion,
    ...(input.templatesDir ? { bundledDir: input.templatesDir } : {}),
  });
  const theirs = parseConfig(templateText, `template:${template}`).config;

  const diff = diffConfigs(withImpliedOptions(mine), theirs);

  if (
    diff.additions.length === 0 &&
    diff.conflicts.length === 0 &&
    !originNeedsWrite
  ) {
    logger.info(
      `${input.name} already matches the ${template} template — nothing to do.`,
    );
    return { status: 'no-change' };
  }

  // Resolve conflicts first, before touching the doc: an aborted resolution
  // must leave the yml exactly as it was.
  const resolved = new Map<SyncConflict, 'mine' | 'template'>();
  const interactive =
    input.interactive ??
    (process.stdin.isTTY && process.stdout.isTTY && !input.yes);
  for (const conflict of diff.conflicts) {
    if (input.prefer) {
      resolved.set(conflict, input.prefer);
      continue;
    }
    if (!interactive) {
      // No way to ask and no policy given: do not overwrite silently.
      const lines = diff.conflicts
        .map(
          (c) =>
            `  ${c.label}: yours is ${JSON.stringify(c.mine)}, the template's is ${JSON.stringify(c.theirs)}`,
        )
        .join('\n');
      throw new Error(
        `${diff.conflicts.length} attribute(s) differ between ${input.name} and the ${input.template} template:\n${lines}\n` +
          `Re-run interactively to decide each one, or pass --prefer=mine|template to resolve them all the same way.`,
      );
    }
    const choice = input.askConflict
      ? await input.askConflict(conflict)
      : await promptConflict(conflict);
    resolved.set(conflict, choice);
  }

  // A comment above a section can hang on the last entry before it. Put it back
  // first, or it ends up above an entry appended there.
  relocateLeakedSectionComments(doc);

  // Apply. Whole new entries append to their section; set members go through
  // the dedup-aware mutators; attributes and chosen template values are set in
  // place. Appending never shifts an existing entry's index, so the conflict
  // paths (computed against the current yml) stay valid.
  for (const add of diff.additions) {
    switch (add.kind) {
      case 'feature':
      case 'service':
      case 'mcpServer':
      case 'repo':
      case 'language':
        appendToSeq(doc, add.path[0] as string, add.value);
        break;
      case 'aptPackage':
        addAptPackagesToDoc(doc, [add.value as string]);
        break;
      case 'port':
        addPortsToDoc(doc, [add.value as number]);
        break;
      case 'installUrl':
        addInstallUrlToDoc(doc, add.value as string);
        break;
      case 'attr':
        doc.setIn(add.path, add.value);
        break;
    }
  }
  // `agent-roles` out of a template names no agent when the template leaves the
  // agent to the builder. The ones this workbench has get their model and
  // effort lines, as `add-feature` writes them.
  if (
    diff.additions.some(
      (a) =>
        a.kind === 'feature' &&
        matchMonocerosFeature((a.value as { ref: string }).ref)?.name ===
          'agent-roles',
    )
  ) {
    addInstalledAgentsToRoles(doc);
  }
  for (const [conflict, choice] of resolved) {
    if (choice === 'template') doc.setIn(conflict.path, conflict.theirs);
  }

  // Record the origin when a template was named explicitly: replace the existing
  // `template:` line or add one. Left out (synced against the recorded one), the
  // line is already in the yml and survives the round-trip untouched.
  let merged = stringifyConfig(doc);
  if (input.template !== undefined) {
    merged = setTemplateOriginLine(merged, input.template);
  }
  await fs.writeFile(ymlPath, merged, 'utf8');

  // Seed the `${VAR}` references the merged yml now carries into `<name>.env`:
  // a service's with the dev defaults it ships with, as `init` and
  // `add-service` do, everything else blank, so a missing credential surfaces
  // as a key to fill rather than an apply that fails inside the container.
  // Upsert: existing keys and values are left as they are. The refs are read
  // from the parsed values, not the yml text, so a `${VAR}` literal in a
  // comment is never mistaken for a credential.
  const { services = [], ...rest } = doc.toJSON() as {
    services?: { name: string; ref?: string }[];
  };
  const seeds: Record<string, string> = Object.assign(
    Object.fromEntries(envRefsIn(JSON.stringify(rest)).map((v) => [v, ''])),
    ...(services ?? []).map(serviceEnvSeeds),
  );
  if (Object.keys(seeds).length > 0) {
    await ensureEnvGitignored(containerConfigsDir(home));
    const envPath = containerEnvPath(input.name, home);
    const { added } = await ensureEnvVars(envPath, input.name, seeds);
    const withDefault = added.filter((key) => seeds[key]);
    if (withDefault.length > 0) {
      logger.info(
        `Seeded ${withDefault.join(', ')} into ${input.name}.env (dev-defaults, change them there if needed).`,
      );
    }
    const shared = readEnvFile(globalEnvPath(home));
    // Ask for the ones a feature or an MCP server brought, as `init` and
    // `add-*` do. The prompt's own summary names those still empty.
    const asked = new Set<string>();
    if (input.promptEnv ?? shouldPromptForEnv(input.yes)) {
      const { config } = parseConfig(merged, ymlPath);
      const candidates = [
        ...collectEnvPromptCandidates(
          config.features ?? [],
          loadFeatureManifestSummary,
        ),
        ...collectMcpEnvPromptCandidates(
          config.mcpServers ?? [],
          await loadDescriptorCatalog(),
        ),
      ].filter((c) => {
        if (!added.includes(c.envVar) || asked.has(c.envVar)) return false;
        asked.add(c.envVar);
        return true;
      });
      await promptAndWriteEnvValues(candidates, envPath, input.name, {
        interactive: true,
        name: input.name,
        globalEnvPath: prettyPath(globalEnvPath(home)),
        containerEnvPath: prettyPath(envPath),
        globalValues: shared,
        ...(input.askEnvValue ? { ask: input.askEnvValue } : {}),
        output: (line) => logger.info(line),
        success: (line) => logger.success(line),
      });
    }
    // A value set once for every workbench is not the builder's to fill again.
    const blank = added.filter(
      (key) => !seeds[key] && !asked.has(key) && !(shared[key] ?? '').trim(),
    );
    if (blank.length > 0) {
      logger.info(
        `Seeded ${blank.join(', ')} into ${input.name}.env, fill in the values before the next apply.`,
      );
    }
  }

  const resolvedTheirs = [...resolved.values()].filter(
    (c) => c === 'template',
  ).length;
  if (diff.additions.length > 0 || diff.conflicts.length > 0) {
    logger.success(
      `Synced ${input.name} to the ${template} template: ` +
        `${diff.additions.length} addition(s), ${resolvedTheirs} of ${diff.conflicts.length} conflict(s) taken from the template.`,
    );
  } else {
    logger.success(
      `${input.name} already matched the ${template} template; recorded it as the template to sync against.`,
    );
  }
  if (
    originNeedsWrite &&
    (diff.additions.length > 0 || diff.conflicts.length > 0)
  ) {
    logger.info(
      `Recorded ${template} as ${input.name}'s template; a later \`monoceros sync ${input.name}\` needs no template name.`,
    );
  }
  logger.info(
    `Run \`monoceros apply ${input.name}\` to materialize the changes.`,
  );

  return {
    status: 'updated',
    additions: diff.additions.length,
    conflicts: diff.conflicts.length,
  };
}

/** Ask the builder which value to keep for one conflicting attribute. */
async function promptConflict(
  conflict: SyncConflict,
): Promise<'mine' | 'template'> {
  const choice = await consola.prompt(
    `${conflict.label} differs. Keep yours (${JSON.stringify(conflict.mine)}) or take the template's (${JSON.stringify(conflict.theirs)})?`,
    {
      type: 'select',
      options: [
        {
          label: `Keep mine (${JSON.stringify(conflict.mine)})`,
          value: 'mine',
        },
        {
          label: `Take the template's (${JSON.stringify(conflict.theirs)})`,
          value: 'template',
        },
      ],
      // Ctrl-C returns the cancel symbol rather than killing the process, so we
      // can abort the whole sync without writing anything.
      cancel: 'symbol',
    },
  );
  // A cancel (Ctrl-C) is the symbol: abort, do not fall through to a value.
  if (typeof choice === 'symbol') throw new SyncAbortedError();
  return choice === 'template' ? 'template' : 'mine';
}

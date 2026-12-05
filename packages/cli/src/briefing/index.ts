import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { CommandDef } from 'citty';
import type { CreateOptions } from '../create/types.js';
import type { Component } from '../init/components.js';
import {
  agentsMdInputFromCreateOptions,
  generateAgentsMd,
  resolveLineCount,
} from './agents-md.js';
import { generateClaudeMd } from './claude-md.js';
import { generateCommandsMd } from './commands-md.js';
import { generateConventionsMd } from './conventions-md.js';
import { generateDeployMd } from './deploy-md.js';
import { generateResourcesMd } from './resources-md.js';
import { generateServersMd } from './servers-md.js';
import { replaceMarkerBlock, wrapWithMarkers } from './markers.js';
import {
  loadFeatureManifestSummary,
  type FeatureManifestSummary,
} from '../init/manifest.js';
import { readFeatureBriefings } from '../features/briefing.js';
import { readManagedProcesses } from '../features/processes.js';

/**
 * Write the briefing files into the container workspace:
 *
 *   <targetDir>/AGENTS.md           — Monoceros block in markers + user notes
 *   <targetDir>/CLAUDE.md           — `@AGENTS.md` import in markers + user notes
 *   <targetDir>/.monoceros/conventions.md — the conventions chapter
 *   <targetDir>/.monoceros/servers.md     — the long-running-server chapter
 *   <targetDir>/.monoceros/resources.md   - the memory and CPU limits chapter
 *   <targetDir>/.monoceros/commands.md  — per-subcommand reference
 *   <targetDir>/.monoceros/deploy.md    — pipeline compose parts, when any
 *                                         configured service has one
 *
 * Both AGENTS.md and CLAUDE.md use marker-aware writes: if an existing
 * file already has the `<!-- monoceros:begin -->` /
 * `<!-- monoceros:end -->` pair, only the content between markers is
 * replaced and user notes outside survive. If markers are missing, the
 * whole file is rewritten with markers (Monoceros treats files without
 * markers as its own).
 *
 * CLAUDE.md is wrapped in markers too — even though the Monoceros
 * block is just `@AGENTS.md`. The cost is a few extra lines, and it
 * lets a builder add Claude-Code-specific instructions below the
 * markers without losing them on re-apply (e.g. Claude-only behaviour
 * rules that wouldn't make sense in the multi-tool AGENTS.md).
 * AGENTS.md is still the better place for content shared across
 * tools.
 *
 * conventions.md, servers.md, resources.md, commands.md and deploy.md are
 * always rewritten in full - all five are 100%
 * Monoceros-owned and not a place where user notes belong. deploy.md is
 * removed again when the last service that contributed to it leaves the
 * yml, so a stale parts list can't outlive the services it describes.
 */
export async function writeBriefing(input: WriteBriefingInput): Promise<void> {
  const subCommands = input.subCommands ?? (await loadSubCommandsDynamic());

  const manifestLoader =
    input.manifestLoader ?? ((ref: string) => loadFeatureManifestSummary(ref));
  const agentsInput = agentsMdInputFromCreateOptions(
    input.createOpts,
    featureDisplayMap(input.components),
    manifestLoader,
    input.hostPort ?? 80,
  );
  // Read from the workspace, so every writer (apply, add-port, …) keeps them.
  agentsInput.processes = await readManagedProcesses(input.targetDir);
  agentsInput.featureBriefings = await readFeatureBriefings(input.targetDir);
  const agentsBody = generateAgentsMd(agentsInput);
  const claudeBody = generateClaudeMd();
  const commandsBody = generateCommandsMd(subCommands);
  const conventionsBody = generateConventionsMd(agentsInput);
  const serversBody = generateServersMd(agentsInput);
  const resourcesBody = generateResourcesMd(agentsInput);
  const deployBody = generateDeployMd(input.createOpts.services);

  await writeMarkerAware(path.join(input.targetDir, 'AGENTS.md'), agentsBody);
  await writeMarkerAware(path.join(input.targetDir, 'CLAUDE.md'), claudeBody);

  const monocerosDir = path.join(input.targetDir, '.monoceros');
  await fs.mkdir(monocerosDir, { recursive: true });
  await fs.writeFile(
    path.join(monocerosDir, 'commands.md'),
    commandsBody,
    'utf8',
  );
  await fs.writeFile(
    path.join(monocerosDir, 'conventions.md'),
    conventionsBody,
    'utf8',
  );
  await fs.writeFile(
    path.join(monocerosDir, 'servers.md'),
    serversBody,
    'utf8',
  );
  await fs.writeFile(
    path.join(monocerosDir, 'resources.md'),
    resourcesBody,
    'utf8',
  );

  const deployPath = path.join(monocerosDir, 'deploy.md');
  if (deployBody) {
    await fs.writeFile(deployPath, deployBody, 'utf8');
  } else {
    await fs.rm(deployPath, { force: true });
  }
}

export interface WriteBriefingInput {
  /** Absolute path to `<MONOCEROS_HOME>/container/<name>/`. */
  targetDir: string;
  createOpts: CreateOptions;
  /** Loaded component catalog — used to map feature refs to display names. */
  components: ReadonlyMap<string, Component>;
  /**
   * Resolved Traefik host port (`MONOCEROS_HOST_PORT`, default 80). Flows
   * into the briefing's `.localhost` URLs so a non-80 proxy port shows
   * the correct `:<port>` suffix. Optional; defaults to 80.
   */
  hostPort?: number;
  /**
   * Pre-loaded citty subcommand map. Tests pass a minimal map here;
   * runtime callers can leave this `undefined` and the function will
   * dynamically import `../main.js` to break the static import cycle
   * (apply imports briefing, briefing would otherwise need to import
   * the command list which imports apply).
   */
  subCommands?: Record<string, CommandDef | unknown>;
  /**
   * Resolver for feature manifests by ref. Defaults to
   * `loadFeatureManifestSummary` from `init/manifest.ts`, which reads
   * from the workbench checkout or the bundled features directory.
   * Tests pass a stub map to keep the manifest content under test
   * control.
   */
  manifestLoader?: (ref: string) => FeatureManifestSummary | undefined;
}

/**
 * Build a `featureRef → displayName` map from the components catalog.
 * Walks every component with category === 'feature' and indexes by
 * the OCI ref each contributes. Multiple components may map to the
 * same ref (`atlassian.yml` and `atlassian/twg.yml` both reference
 * the `atlassian` feature) — the first one wins, since they share a
 * displayName from the user's perspective.
 */
function featureDisplayMap(
  components: ReadonlyMap<string, Component>,
): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  for (const comp of components.values()) {
    if (comp.file.category !== 'feature') continue;
    for (const contribution of comp.file.contributes.features ?? []) {
      if (!out.has(contribution.ref)) {
        out.set(contribution.ref, comp.file.displayName);
      }
    }
  }
  return out;
}

/**
 * Marker-aware write: if the file already exists and contains both
 * begin/end markers, replace only the content between them and keep
 * everything outside (user notes). If the markers are missing or the
 * file doesn't exist, write a fresh marker-wrapped body. Used for both
 * AGENTS.md and CLAUDE.md.
 *
 * The line count the briefing states about itself is resolved here, on
 * the assembled file — including the markers and whatever the user keeps
 * outside them, because that is what `wc -l` and a truncated read see.
 */
async function writeMarkerAware(filePath: string, body: string): Promise<void> {
  let existing: string | null = null;
  try {
    existing = await fs.readFile(filePath, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  if (existing) {
    const updated = replaceMarkerBlock(existing, body);
    if (updated !== null) {
      await fs.writeFile(filePath, resolveLineCount(updated), 'utf8');
      return;
    }
    // Markers missing — treat as Monoceros-owned, full rewrite.
  }
  await fs.writeFile(filePath, resolveLineCount(wrapWithMarkers(body)), 'utf8');
}

async function loadSubCommandsDynamic(): Promise<Record<string, unknown>> {
  // Dynamic import to avoid a static module cycle: apply/index.ts
  // imports briefing, and main.ts (whose subCommands we want) imports
  // every command, including the apply command which imports
  // apply/index.ts. By the time this function runs — after `apply`
  // has already executed — main.ts is fully evaluated.
  const mod = (await import('../main.js')) as {
    main: { subCommands?: Record<string, unknown> };
  };
  return mod.main.subCommands ?? {};
}

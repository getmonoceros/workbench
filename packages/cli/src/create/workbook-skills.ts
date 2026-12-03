import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { consola } from 'consola';
import { WORKBOOK_FEATURE, hasWorkbookFeature } from '../workbook/provision.js';
import { AGENTS, presentAgents } from './agent-roles.js';
import { DOCS_MCP_NAME, registersDocsServer } from './discovery-atlassian.js';
import { notice, skillLayout } from './skill-sets.js';
import type { CreateOptions } from './types.js';

/**
 * The `workbook` feature's skills (#159) ship with its viewer, in the
 * `@getmonoceros/workbook` package, and the package writes them itself, in the
 * container, from the feature's refresh hook on every apply (ADR 0073). They
 * write against the schema the viewer reads, so text and viewer change in one
 * repository and reach the workbench as one package. The CLI keeps no copy.
 *
 * What is left here is what the package cannot do from inside a container
 * that no longer has the feature: take its skills out again. Each skills
 * directory is a persistent bind mount, so they would outlive the feature.
 * They are recognised by the notice the package writes into every one, so the
 * CLI needs no list of names that could drift from the package's.
 *
 * And the hint for the docs MCP server, which the technical brief reads the
 * component catalog from.
 */
export async function writeWorkbookSkills(
  targetDir: string,
  containerName: string,
  opts: Pick<CreateOptions, 'features' | 'mcpServers'>,
): Promise<void> {
  if (!hasWorkbookFeature(opts.features)) {
    for (const agent of AGENTS) await removeWorkbookSkills(targetDir, agent);
    return;
  }
  // Without a coding agent the feature is the viewer alone, which is a fine
  // way to use it, so that is not worth a hint.
  if (presentAgents(opts.features).length === 0) return;
  if (!registersDocsServer(opts.mcpServers)) {
    consola.warn(
      `[${WORKBOOK_FEATURE}] the technical brief skill reads the component catalog from the ${DOCS_MCP_NAME} MCP server, which this workbench does not register. Add it with:\n` +
        `  monoceros add-mcp-server ${containerName} ${DOCS_MCP_NAME}`,
    );
  }
}

async function carriesNotice(file: string): Promise<boolean> {
  try {
    return (await fsp.readFile(file, 'utf8')).includes(
      notice(WORKBOOK_FEATURE),
    );
  } catch {
    return false;
  }
}

/** Every skill, and OpenCode command, the workbook package wrote for one agent. */
async function removeWorkbookSkills(
  targetDir: string,
  agent: (typeof AGENTS)[number],
): Promise<void> {
  const { skillsDir, commandsDir } = skillLayout(targetDir, agent);
  const skills = await fsp
    .readdir(skillsDir, { withFileTypes: true })
    .catch(() => []);
  for (const entry of skills) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(skillsDir, entry.name);
    if (await carriesNotice(path.join(dir, 'SKILL.md')))
      await fsp.rm(dir, { recursive: true, force: true });
  }
  if (!commandsDir) return;
  for (const name of await fsp.readdir(commandsDir).catch(() => [])) {
    const file = path.join(commandsDir, name);
    if (name.endsWith('.md') && (await carriesNotice(file)))
      await fsp.rm(file, { force: true });
  }
}

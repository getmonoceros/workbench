import { consola } from 'consola';
import { WORKBOOK_FEATURE, hasWorkbookFeature } from '../workbook/provision.js';
import { AGENTS, presentAgents } from './agent-roles.js';
import { DOCS_MCP_NAME, registersDocsServer } from './discovery-atlassian.js';
import { removeSkillSet, writeSkillSet, type SkillSet } from './skill-sets.js';
import type { CreateOptions } from './types.js';

/**
 * The `workbook` feature's skills (#159): the discovery written as files into
 * a project's `.workbook/`, which the feature's viewer renders. The same seven
 * steps as `discovery-atlassian` (brief, personas and journeys, domain model,
 * design, technical frame, planning, handoff), with the Workbook as the target
 * instead of Confluence and Jira. Written at apply for every coding agent in
 * the workbench, the way `discovery-atlassian` is (ADR 0068).
 *
 * The skills write against the schema that ships with the viewer. The rules
 * every skill shares (where the Workbook lives, the file format, the commit
 * with its `Workbook-Change:` trailers, the discovery rules) are kept once in
 * `shared/references/workbook-rules.md`.
 */

/** The skills, by directory name. Also what is removed when they go. */
export const WORKBOOK_SKILLS = [
  'discovery-brief-workbook',
  'discovery-personas-journeys-workbook',
  'discovery-domain-model-workbook',
  'discovery-design-workbook',
  'discovery-tech-frame-workbook',
  'planning-stories-tasks-workbook',
  'handoff-project-files-workbook',
] as const;

/** Which file under `shared/` goes into which skills. */
export const WORKBOOK_SHARED: Readonly<Record<string, readonly string[]>> = {
  'references/workbook-rules.md': WORKBOOK_SKILLS,
};

const WORKBOOK: SkillSet = {
  feature: WORKBOOK_FEATURE,
  skills: WORKBOOK_SKILLS,
  shared: WORKBOOK_SHARED,
};

/**
 * Write the Workbook skills for every coding agent present, or remove them
 * where the feature or the agent is gone: each skills directory is a
 * persistent bind mount. Without a coding agent the feature is the viewer
 * alone, which is a fine way to use it, so that is not worth a hint.
 */
export async function writeWorkbookSkills(
  targetDir: string,
  containerName: string,
  opts: Pick<CreateOptions, 'features' | 'mcpServers'>,
): Promise<void> {
  const enabled = hasWorkbookFeature(opts.features);
  const agents = enabled ? presentAgents(opts.features) : [];

  for (const agent of AGENTS) {
    if (!agents.includes(agent))
      await removeSkillSet(targetDir, agent, WORKBOOK);
  }
  if (agents.length === 0) return;

  if (!registersDocsServer(opts.mcpServers)) {
    consola.warn(
      `[${WORKBOOK_FEATURE}] the technical brief skill reads the component catalog from the ${DOCS_MCP_NAME} MCP server, which this workbench does not register. Add it with:\n` +
        `  monoceros add-mcp-server ${containerName} ${DOCS_MCP_NAME}`,
    );
  }
  for (const agent of agents) {
    await writeSkillSet(targetDir, agent, WORKBOOK);
  }
}

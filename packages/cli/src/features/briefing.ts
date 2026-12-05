import { promises as fs } from 'node:fs';
import path from 'node:path';

/**
 * What a feature tells the agent beyond its catalog `briefing` lines (ADR
 * 0074). A feature's install.sh drops `briefing.d/<feature>.sh` into the image;
 * `post-create.sh` runs it on every apply, after the refresh hooks, and keeps
 * its output in the workspace, where every later briefing write reads it. So
 * the text changes with the feature, not with the CLI.
 */
export const BRIEFING_D = '/usr/local/share/monoceros/briefing.d';

/** Workspace-relative directory the outputs are kept in, one `<feature>.md` each. */
export const FEATURE_BRIEFING_DIR = path.join('.monoceros', 'feature-briefing');

/** The kept outputs, by feature name, skipping empty ones. */
export async function readFeatureBriefings(
  workspaceDir: string,
): Promise<{ feature: string; text: string }[]> {
  const dir = path.join(workspaceDir, FEATURE_BRIEFING_DIR);
  let names: string[];
  try {
    names = await fs.readdir(dir);
  } catch {
    return [];
  }
  const out: { feature: string; text: string }[] = [];
  for (const file of names.filter((n) => n.endsWith('.md')).sort()) {
    const text = (await fs.readFile(path.join(dir, file), 'utf8')).trim();
    if (text) out.push({ feature: file.slice(0, -3), text });
  }
  return out;
}

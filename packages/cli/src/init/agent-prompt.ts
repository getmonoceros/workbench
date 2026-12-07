import { createInterface } from 'node:readline/promises';
import type { CatalogComponent } from '../catalog/load.js';
import { colorsFor } from '../util/format.js';
import { matchMonocerosFeature } from '../util/ref.js';

/**
 * The coding agent question `init` asks when the yml it wrote has none.
 *
 * Which features are coding agents is said by their descriptors
 * (`feature.codingAgent`), not by a list in here, so a template can leave the
 * agent to the builder and the question offers whatever the catalog marks.
 * Whether to ask is read off the finished file, like the env prompt: a
 * template, the `--with-*` flags and the two combined are all just entries in
 * it by then, and an agent in any of them answers the question.
 */

/** One coding agent the builder can pick. */
export interface CodingAgentChoice {
  /** The catalog selector `add-feature` takes (`claude`). */
  selector: string;
  /** The feature id its ref carries (`claude-code`). */
  id: string;
  displayName: string;
}

/** Every feature the catalog marks as a coding agent, sorted by selector. */
export function codingAgentChoices(
  catalog: ReadonlyMap<string, CatalogComponent>,
): CodingAgentChoice[] {
  const out: CodingAgentChoice[] = [];
  for (const { descriptor } of catalog.values()) {
    if (descriptor.category !== 'feature') continue;
    if (!descriptor.feature?.codingAgent) continue;
    out.push({
      selector: descriptor.name ?? descriptor.id,
      id: descriptor.id,
      displayName: descriptor.displayName,
    });
  }
  return out.sort((a, b) => a.selector.localeCompare(b.selector));
}

/** Whether these feature refs carry one of the given coding agents. */
export function hasCodingAgent(
  refs: readonly string[],
  choices: readonly CodingAgentChoice[],
): boolean {
  const ids = new Set(choices.map((c) => c.id));
  return refs.some((ref) => ids.has(matchMonocerosFeature(ref)?.name ?? ''));
}

/** What init says when it did not ask and the workbench has no agent. */
export function noCodingAgentHint(
  containerName: string,
  choices: readonly CodingAgentChoice[],
): string {
  return [
    'This workbench has no coding agent yet. Add one with:',
    ...choices.map(
      (c) => `  monoceros add-feature ${containerName} ${c.selector}`,
    ),
  ].join('\n');
}

/**
 * Turn an answer into selectors. Takes numbers from the list and selectors,
 * separated by commas or spaces, so `1,3` and `claude opencode` both work.
 * Empty means none. Returns undefined for an entry that is neither.
 */
export function parseCodingAgentAnswer(
  answer: string,
  choices: readonly CodingAgentChoice[],
): string[] | undefined {
  const picked: string[] = [];
  for (const token of answer.split(/[\s,]+/).filter((t) => t.length > 0)) {
    const index = /^\d+$/.test(token) ? Number(token) - 1 : -1;
    const choice =
      choices[index] ?? choices.find((c) => c.selector === token.toLowerCase());
    if (!choice) return undefined;
    if (!picked.includes(choice.selector)) picked.push(choice.selector);
  }
  return picked;
}

/**
 * Ask which coding agents the workbench gets, as selectors. A plain readline
 * prompt in the look of the env prompt, the same yellow `?`. An answer that
 * names something not on the list is asked again, with the reason.
 */
export async function askCodingAgents(
  containerName: string,
  choices: readonly CodingAgentChoice[],
): Promise<string[]> {
  const c = colorsFor(process.stdout);
  const width = Math.max(...choices.map((x) => x.displayName.length));
  process.stdout.write(
    `\n${c.bold(c.yellow('?'))} ${c.bold(`Which coding agent should ${containerName} get?`)}\n` +
      `  Pick one or more by number, separated by commas. Leave it empty to add one later with \`monoceros add-feature\`.\n` +
      choices
        .map(
          (x, i) =>
            `  ${i + 1}  ${x.displayName.padEnd(width)}  ${c.dim(x.selector)}\n`,
        )
        .join(''),
  );
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    for (;;) {
      const answer = await rl.question(`  ${c.yellow('›')} `);
      const picked = parseCodingAgentAnswer(answer, choices);
      if (picked) return picked;
      process.stdout.write(
        `  ${c.yellow(`"${answer.trim()}" is not on the list. Type the numbers, for example 1 or 1,3.`)}\n`,
      );
    }
  } finally {
    rl.close();
  }
}

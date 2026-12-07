import { describe, expect, it } from 'vitest';
import { loadDescriptorCatalog } from '../src/catalog/load.js';
import { AGENTS } from '../src/create/agent-roles.js';
import {
  codingAgentChoices,
  hasCodingAgent,
  parseCodingAgentAnswer,
} from '../src/init/agent-prompt.js';

describe('coding agent choices', async () => {
  const choices = codingAgentChoices(await loadDescriptorCatalog());

  it('offers the features the catalog marks as coding agents', () => {
    expect(choices.map((c) => c.selector)).toEqual([
      'claude',
      'copilot',
      'opencode',
    ]);
  });

  it('marks exactly the agents agent-roles knows', () => {
    // The roles still keep their own list (AGENTS). A marked agent the roles
    // do not know would be offered by init and then get no role lines.
    expect(choices.map((c) => c.id).sort()).toEqual([...AGENTS].sort());
  });

  it('finds an agent by its ref', () => {
    expect(
      hasCodingAgent(
        ['ghcr.io/getmonoceros/monoceros-features/opencode:1'],
        choices,
      ),
    ).toBe(true);
    expect(
      hasCodingAgent(
        ['ghcr.io/getmonoceros/monoceros-features/workbook:1'],
        choices,
      ),
    ).toBe(false);
  });

  it('reads numbers and selectors, and refuses anything else', () => {
    expect(parseCodingAgentAnswer('', choices)).toEqual([]);
    expect(parseCodingAgentAnswer('1,3', choices)).toEqual([
      'claude',
      'opencode',
    ]);
    expect(parseCodingAgentAnswer('opencode 1 1', choices)).toEqual([
      'opencode',
      'claude',
    ]);
    expect(parseCodingAgentAnswer('4', choices)).toBeUndefined();
    expect(parseCodingAgentAnswer('codex', choices)).toBeUndefined();
  });
});

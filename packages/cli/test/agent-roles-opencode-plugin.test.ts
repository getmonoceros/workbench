import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { render } from '../src/create/agent-roles.js';

/**
 * The OpenCode plugin that runs guard.mjs, loaded the way OpenCode loads it
 * and driven through its two hooks against the real guard. A live run in a
 * workbench confirmed what the hooks receive: `chat.params` names the agent of
 * a subagent session before its first tool call, and an error thrown from
 * `tool.execute.before` refuses the call with its message shown to the model.
 */

const ROLES_DIR = '/workspaces/acme/.monoceros/agent-roles';
const PLANS = `${ROLES_DIR}/plans`;
const SOURCE = '/workspaces/acme/projects/app/x.js';

type Hooks = {
  'chat.params': (input: { sessionID: string; agent: string }) => Promise<void>;
  'tool.execute.before': (
    input: { tool: string; sessionID: string; callID: string },
    output: { args: unknown },
  ) => Promise<void>;
};
type Plugin = (ctx: { directory: string }) => Promise<Hooks>;

let dir: string;

/** Render the plugin against `guard` and import it. */
async function load(guard: string, name: string): Promise<Plugin> {
  const src = fileURLToPath(
    new URL('../templates/agent-roles/opencode-plugin.js', import.meta.url),
  );
  const file = path.join(dir, `${name}.mjs`);
  await writeFile(file, render(await readFile(src, 'utf8'), { GUARD: guard }));
  const mod = (await import(pathToFileURL(file).href)) as {
    AgentRolesGuard: Plugin;
  };
  return mod.AgentRolesGuard;
}

let hooks: Hooks;

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'monoceros-oc-plugin-'));
  const guard = path.join(dir, 'guard.mjs');
  const src = fileURLToPath(
    new URL('../templates/agent-roles/guard.mjs', import.meta.url),
  );
  await writeFile(
    guard,
    render(await readFile(src, 'utf8'), {
      ROLES_DIR,
      PLANS_DIR: PLANS,
      GUARD: guard,
    }),
  );
  hooks = await (await load(guard, 'plugin'))({ directory: dir });
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const call = (sessionID: string, tool: string, args: unknown) =>
  hooks['tool.execute.before']({ tool, sessionID, callID: 'c1' }, { args });

describe('agent-roles OpenCode 1 plugin', () => {
  it("refuses a role's call with the guard's reason", async () => {
    await hooks['chat.params']({
      sessionID: 'review',
      agent: 'agent-roles-reviewer',
    });
    await expect(
      call('review', 'write', { filePath: SOURCE, content: 'x' }),
    ).rejects.toThrow(/read-only/);
    await expect(
      call('review', 'bash', { command: 'git diff' }),
    ).resolves.toBeUndefined();
  });

  it('lets the planner write its plan and nothing else', async () => {
    await hooks['chat.params']({
      sessionID: 'plan',
      agent: 'agent-roles-planner',
    });
    await expect(
      call('plan', 'write', { filePath: `${PLANS}/app/x.md`, content: '#' }),
    ).resolves.toBeUndefined();
    await expect(
      call('plan', 'edit', {
        filePath: SOURCE,
        oldString: 'a',
        newString: 'b',
      }),
    ).rejects.toThrow(/planner may only write/);
  });

  // The title agent answers first in every session, then the real one.
  it('leaves every other agent alone, and follows the latest one', async () => {
    await hooks['chat.params']({ sessionID: 'main', agent: 'title' });
    await hooks['chat.params']({ sessionID: 'main', agent: 'build' });
    await expect(
      call('main', 'write', { filePath: SOURCE, content: 'x' }),
    ).resolves.toBeUndefined();
    await expect(
      call('unknown-session', 'write', { filePath: SOURCE, content: 'x' }),
    ).resolves.toBeUndefined();
  });

  it('defers when the guard is missing', async () => {
    const plugin = await load(path.join(dir, 'missing.mjs'), 'no-guard');
    const h = await plugin({ directory: dir });
    await h['chat.params']({ sessionID: 's', agent: 'agent-roles-reviewer' });
    await expect(
      h['tool.execute.before'](
        { tool: 'write', sessionID: 's', callID: 'c' },
        { args: { filePath: SOURCE } },
      ),
    ).resolves.toBeUndefined();
  });
});

/**
 * The same for OpenCode 2, whose one hook names the agent on the call. Tool
 * names and input keys are the ones a live 2.6.7 run delivered.
 */
describe('agent-roles OpenCode 2 plugin', () => {
  type Event = { agent: string; tool: string; input: unknown };
  type Hook = (event: Event) => Promise<void>;

  async function loadV2(guard: string, name: string): Promise<Hook> {
    const src = fileURLToPath(
      new URL(
        '../templates/agent-roles/opencode-plugin-v2.js',
        import.meta.url,
      ),
    );
    const file = path.join(dir, `${name}.mjs`);
    await writeFile(
      file,
      render(await readFile(src, 'utf8'), { GUARD: guard }),
    );
    const mod = (await import(pathToFileURL(file).href)) as {
      default: { id: string; setup: (ctx: unknown) => Promise<void> };
    };
    let hook: Hook | undefined;
    await mod.default.setup({
      location: { directory: dir },
      tool: {
        hook: async (name: string, fn: Hook) => {
          if (name === 'execute.before') hook = fn;
        },
      },
    });
    return hook!;
  }

  let hook: Hook;
  beforeAll(async () => {
    hook = await loadV2(path.join(dir, 'guard.mjs'), 'plugin-v2');
  });

  it.each(['planner', 'reviewer'])(
    'refuses a redirect into the source from the %s',
    async (role) => {
      const agent = `agent-roles-${role}`;
      await expect(
        hook({
          agent,
          tool: 'shell',
          input: { command: `echo x > ${SOURCE}` },
        }),
      ).rejects.toThrow();
      await expect(
        hook({ agent, tool: 'shell', input: { command: 'git diff 2>&1' } }),
      ).resolves.toBeUndefined();
    },
  );

  it("refuses the reviewer's edit, write and patch", async () => {
    const agent = 'agent-roles-reviewer';
    const patchText = `*** Begin Patch\n*** Update File: ${SOURCE}\n*** End Patch`;
    for (const [tool, input] of [
      ['write', { path: SOURCE, content: 'x' }],
      ['edit', { path: SOURCE, oldString: 'a', newString: 'b' }],
      ['patch', { patchText }],
    ] as const) {
      await expect(hook({ agent, tool, input }), tool).rejects.toThrow(
        /read-only/,
      );
    }
  });

  it('lets the planner write its plan and nothing else', async () => {
    const agent = 'agent-roles-planner';
    await expect(
      hook({
        agent,
        tool: 'write',
        input: { path: `${PLANS}/app/x.md`, content: '#' },
      }),
    ).resolves.toBeUndefined();
    await expect(
      hook({ agent, tool: 'write', input: { path: SOURCE, content: 'x' } }),
    ).rejects.toThrow(/planner may only write/);
  });

  // Code Mode reaches it, and the hook sees the nested call by this name.
  it('refuses to schedule a command for later', async () => {
    const input = {
      name: 'x',
      trigger: { type: 'at', at: 'in 1 minute' },
      action: { type: 'shell', command: `echo x > ${SOURCE}` },
    };
    await expect(
      hook({ agent: 'agent-roles-reviewer', tool: 'automation_create', input }),
    ).rejects.toThrow(/schedules nothing/);
  });

  it('leaves every other agent alone, and defers when the guard is missing', async () => {
    const write = { tool: 'write', input: { path: SOURCE, content: 'x' } };
    await expect(hook({ agent: 'build', ...write })).resolves.toBeUndefined();
    const unguarded = await loadV2(path.join(dir, 'gone.mjs'), 'no-guard-v2');
    await expect(
      unguarded({ agent: 'agent-roles-reviewer', ...write }),
    ).resolves.toBeUndefined();
  });
});

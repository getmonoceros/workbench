import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runInit } from '../src/init/index.js';
import { parseConfig } from '../src/config/index.js';
import {
  listWorkbenchTemplates,
  renderWorkbenchTemplate,
} from '../src/init/templates.js';
import { loadFeatureManifestSummary } from '../src/init/manifest.js';

const silentLogger = { success: () => {}, info: () => {} };

/**
 * A stand-in template dir. The tests drive the mechanism, not the shipped
 * `discovery-atlassian` content — a fixture keeps them from breaking every time
 * that file gains a component.
 */
async function writeTemplate(dir: string, name: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  await writeFile(
    path.join(dir, `${name}.yml`),
    [
      '# The workbench `__MONOCEROS_NAME__`, from a template.',
      'schemaVersion: 1',
      'name: __MONOCEROS_NAME__',
      'runtimeVersion: __MONOCEROS_RUNTIME_VERSION__',
      'features:',
      '  - ref: ghcr.io/getmonoceros/monoceros-features/claude-code:1',
      '    options:',
      '      permissionMode: auto',
      '      apiKey: ${CLAUDE_CODE_API_KEY}',
      '    plugins:',
      '      - url: https://github.com/getmonoceros/monoceros-discovery.git',
      '        enable:',
      '          - discovery-atlassian',
      '',
    ].join('\n'),
    'utf8',
  );
}

/** A builder template that registers context7, in MONOCEROS_HOME. */
async function writeMcpTemplate(monocerosHome: string): Promise<void> {
  const userDir = path.join(monocerosHome, 'templates', 'workbenches');
  await mkdir(userDir, { recursive: true });
  await writeFile(
    path.join(userDir, 'withmcp.yml'),
    [
      'schemaVersion: 1',
      'name: __MONOCEROS_NAME__',
      'runtimeVersion: __MONOCEROS_RUNTIME_VERSION__',
      'mcpServers:',
      '  - name: context7',
      '    options:',
      '      apiKey: ${CONTEXT7_API_KEY}',
      '',
    ].join('\n'),
    'utf8',
  );
}

describe('init --template', () => {
  let root: string;
  let monocerosHome: string;
  let templatesDir: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'monoceros-tpl-'));
    monocerosHome = path.join(root, '.local');
    templatesDir = path.join(root, 'templates', 'workbenches');
    await writeTemplate(templatesDir, 'demo');
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('writes the template with the name substituted, keeping the plugin block flags cannot express', async () => {
    await runInit({
      name: 'acme',
      template: 'demo',
      monocerosHome,
      templatesDir,
      yes: true,
      logger: silentLogger,
    });

    const text = await readFile(
      path.join(monocerosHome, 'container-configs', 'acme.yml'),
      'utf8',
    );
    expect(text).toContain('name: acme');
    expect(text).toContain('The workbench `acme`');
    expect(text).not.toContain('__MONOCEROS_NAME__');
    expect(text).not.toContain('__MONOCEROS_RUNTIME_VERSION__');

    const { config } = parseConfig(text);
    const claude = config.features?.[0];
    expect(claude?.ref).toBe(
      'ghcr.io/getmonoceros/monoceros-features/claude-code:1',
    );
    // The reason templates exist: neither the nested plugins block nor a
    // yml-surfaced option can be said on the command line.
    expect(text).toContain('discovery-atlassian');
    expect(claude?.options?.permissionMode).toBe('auto');
  });

  it('records the template it was created from, for a later bare sync', async () => {
    await runInit({
      name: 'acme',
      template: 'demo',
      monocerosHome,
      templatesDir,
      yes: true,
      logger: silentLogger,
    });
    const text = await readFile(
      path.join(monocerosHome, 'container-configs', 'acme.yml'),
      'utf8',
    );
    expect(text).toMatch(/^template: demo$/m);
    expect(parseConfig(text).config.template).toBe('demo');
  });

  it('seeds the template feature credentials into the env file', async () => {
    await runInit({
      name: 'acme',
      template: 'demo',
      monocerosHome,
      templatesDir,
      yes: true,
      logger: silentLogger,
    });
    const env = await readFile(
      path.join(monocerosHome, 'container-configs', 'acme.env'),
      'utf8',
    );
    expect(env).toContain('CLAUDE_CODE_API_KEY=');
  });

  it('applies --with-* on top of the template', async () => {
    await runInit({
      name: 'acme',
      template: 'demo',
      languages: ['node'],
      monocerosHome,
      templatesDir,
      yes: true,
      logger: silentLogger,
    });
    const text = await readFile(
      path.join(monocerosHome, 'container-configs', 'acme.yml'),
      'utf8',
    );
    const { config } = parseConfig(text);
    expect(config.languages?.some((l) => String(l).startsWith('node'))).toBe(
      true,
    );
    // The template's own content survives the add.
    expect(text).toContain('discovery-atlassian');
  });

  it('seeds a service the template carries, with its dev defaults', async () => {
    const userDir = path.join(monocerosHome, 'templates', 'workbenches');
    await mkdir(userDir, { recursive: true });
    await writeFile(
      path.join(userDir, 'withdb.yml'),
      [
        'schemaVersion: 1',
        'name: __MONOCEROS_NAME__',
        'runtimeVersion: __MONOCEROS_RUNTIME_VERSION__',
        'services:',
        '  - name: postgres',
        '    image: postgres:18',
        '    port: 5432',
        '    env:',
        '      POSTGRES_USER: ${POSTGRES_USER}',
        '      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}',
        '      POSTGRES_DB: ${POSTGRES_DB}',
        '',
      ].join('\n'),
      'utf8',
    );
    await runInit({
      name: 'acme',
      template: 'withdb',
      monocerosHome,
      templatesDir,
      yes: true,
      logger: silentLogger,
    });
    const env = await readFile(
      path.join(monocerosHome, 'container-configs', 'acme.env'),
      'utf8',
    );
    // Working dev credentials, not blank keys: a postgres out of a template
    // has to come up the same way one added with `--with-services` does.
    expect(env).toContain('POSTGRES_USER=monoceros');
    expect(env).toContain('POSTGRES_PASSWORD=monoceros');
    expect(env).toContain('POSTGRES_DB=monoceros');
  });

  it('never asks about a service credential, only about feature ones', async () => {
    const userDir = path.join(monocerosHome, 'templates', 'workbenches');
    await mkdir(userDir, { recursive: true });
    await writeFile(
      path.join(userDir, 'both.yml'),
      [
        'schemaVersion: 1',
        'name: __MONOCEROS_NAME__',
        'runtimeVersion: __MONOCEROS_RUNTIME_VERSION__',
        'services:',
        '  - name: postgres',
        '    image: postgres:18',
        '    port: 5432',
        '    env:',
        '      POSTGRES_USER: ${POSTGRES_USER}',
        'features:',
        '  - ref: ghcr.io/getmonoceros/monoceros-features/claude-code:1',
        '    options:',
        '      apiKey: ${CLAUDE_CODE_API_KEY}',
        '',
      ].join('\n'),
      'utf8',
    );
    const asked: string[] = [];
    await runInit({
      name: 'acme',
      template: 'both',
      monocerosHome,
      templatesDir,
      promptEnv: true,
      askEnvValue: async (c) => {
        asked.push(c.envVar);
        return '';
      },
      logger: silentLogger,
    });
    expect(asked).toEqual(['CLAUDE_CODE_API_KEY']);
  });

  it('seeds the credential of an MCP server the template carries', async () => {
    await writeMcpTemplate(monocerosHome);
    await runInit({
      name: 'acme',
      template: 'withmcp',
      monocerosHome,
      templatesDir,
      yes: true,
      logger: silentLogger,
    });
    const env = await readFile(
      path.join(monocerosHome, 'container-configs', 'acme.env'),
      'utf8',
    );
    expect(env).toContain('CONTEXT7_API_KEY=');
  });

  it('seeds it too when --with-mcp-servers names the server the template already has', async () => {
    await writeMcpTemplate(monocerosHome);
    await runInit({
      name: 'acme',
      template: 'withmcp',
      mcpServers: ['context7'],
      monocerosHome,
      templatesDir,
      yes: true,
      logger: silentLogger,
    });
    const env = await readFile(
      path.join(monocerosHome, 'container-configs', 'acme.env'),
      'utf8',
    );
    expect(env).toContain('CONTEXT7_API_KEY=');
  });

  it('leaves neither config nor env file behind when the template fails validation', async () => {
    const userDir = path.join(monocerosHome, 'templates', 'workbenches');
    await mkdir(userDir, { recursive: true });
    await writeFile(
      path.join(userDir, 'broken.yml'),
      [
        'schemaVersion: 1',
        'name: __MONOCEROS_NAME__',
        'runtimeVersion: __MONOCEROS_RUNTIME_VERSION__',
        'services:',
        '  - postgres',
        '',
      ].join('\n'),
      'utf8',
    );
    const opts = {
      name: 'acme',
      template: 'broken',
      monocerosHome,
      templatesDir,
      yes: true,
      logger: silentLogger,
    };
    await expect(runInit(opts)).rejects.toThrow(/Invalid solution config/);
    const configs = path.join(monocerosHome, 'container-configs');
    expect(existsSync(path.join(configs, 'acme.yml'))).toBe(false);
    expect(existsSync(path.join(configs, 'acme.env'))).toBe(false);
    // The point of the rollback: fixing the template and running init again
    // must not stop at "Config already exists".
    await expect(runInit(opts)).rejects.toThrow(/Invalid solution config/);
  });

  it('rejects an unknown template and names the ones that exist', async () => {
    await expect(
      runInit({
        name: 'acme',
        template: 'nope',
        monocerosHome,
        templatesDir,
        yes: true,
        logger: silentLogger,
      }),
    ).rejects.toThrow(/Unknown template: "nope"\. Available: demo\./);
  });

  it('rejects a template name that would escape the templates dir', async () => {
    await expect(
      runInit({
        name: 'acme',
        template: '../../etc/passwd',
        monocerosHome,
        templatesDir,
        yes: true,
        logger: silentLogger,
      }),
    ).rejects.toThrow(/Unknown template/);
  });

  it('leaves no config behind when a --with-* entry is rejected', async () => {
    await expect(
      runInit({
        name: 'acme',
        template: 'demo',
        features: ['definitely-not-a-feature'],
        monocerosHome,
        templatesDir,
        yes: true,
        logger: silentLogger,
      }),
    ).rejects.toThrow();
    expect(
      existsSync(path.join(monocerosHome, 'container-configs', 'acme.yml')),
    ).toBe(false);
  });

  it('still refuses to overwrite an existing config', async () => {
    const opts = {
      name: 'acme',
      template: 'demo',
      monocerosHome,
      templatesDir,
      yes: true,
      logger: silentLogger,
    };
    await runInit(opts);
    await expect(runInit(opts)).rejects.toThrow(/Config already exists/);
  });

  it('finds a template the builder put in MONOCEROS_HOME', async () => {
    await writeTemplate(
      path.join(monocerosHome, 'templates', 'workbenches'),
      'mine',
    );
    await runInit({
      name: 'acme',
      template: 'mine',
      monocerosHome,
      templatesDir,
      yes: true,
      logger: silentLogger,
    });
    const text = await readFile(
      path.join(monocerosHome, 'container-configs', 'acme.yml'),
      'utf8',
    );
    expect(text).toContain('name: acme');
  });

  it("prefers the builder's template over a shipped one of the same name", async () => {
    const userDir = path.join(monocerosHome, 'templates', 'workbenches');
    await mkdir(userDir, { recursive: true });
    await writeFile(
      path.join(userDir, 'demo.yml'),
      [
        'schemaVersion: 1',
        'name: __MONOCEROS_NAME__',
        'runtimeVersion: __MONOCEROS_RUNTIME_VERSION__',
        '# mine, not the shipped one',
        '',
      ].join('\n'),
      'utf8',
    );
    await runInit({
      name: 'acme',
      template: 'demo',
      monocerosHome,
      templatesDir,
      yes: true,
      logger: silentLogger,
    });
    const text = await readFile(
      path.join(monocerosHome, 'container-configs', 'acme.yml'),
      'utf8',
    );
    expect(text).toContain('# mine, not the shipped one');
    expect(text).not.toContain('discovery-atlassian');
  });

  it('lists both directories, each name once', async () => {
    const userDir = path.join(monocerosHome, 'templates', 'workbenches');
    await writeTemplate(userDir, 'mine');
    await writeTemplate(userDir, 'demo');
    expect(
      listWorkbenchTemplates({ userDir, bundledDir: templatesDir }),
    ).toEqual(['demo', 'mine']);
  });

  it('refuses a template name that climbs out with ..', async () => {
    await expect(
      runInit({
        name: 'acme',
        template: '..%2Fdemo'.replace('%2F', '/'),
        monocerosHome,
        templatesDir,
        yes: true,
        logger: silentLogger,
      }),
    ).rejects.toThrow(/Unknown template/);
  });

  it('lists the shipped templates', () => {
    expect(listWorkbenchTemplates()).toContain('discovery-atlassian');
  });

  it.each(listWorkbenchTemplates())(
    'renders the shipped template %s into a config the schema accepts',
    async (name) => {
      const { config } = parseConfig(
        await renderWorkbenchTemplate(name, 'acme'),
      );
      expect(config.name).toBe('acme');
      // The runtime placeholder has to be substituted, or apply pulls an image
      // tagged with the literal placeholder.
      expect(config.runtimeVersion).toMatch(/^\d+\.\d+\.\d+$/);
    },
  );

  it.each(listWorkbenchTemplates())(
    'names only options the catalog still has, in %s',
    async (name) => {
      const { config } = parseConfig(
        await renderWorkbenchTemplate(name, 'acme'),
      );
      // A template is a frozen copy of a yml, so a renamed or retired option
      // would sit in it unnoticed until an apply rejected it.
      for (const feature of config.features ?? []) {
        const summary = loadFeatureManifestSummary(feature.ref);
        expect(summary, `no descriptor for ${feature.ref}`).toBeDefined();
        for (const key of Object.keys(feature.options ?? {})) {
          expect(
            summary!.optionNames,
            `${feature.ref} has no option '${key}'`,
          ).toContain(key);
        }
      }
    },
  );

  it.each(listWorkbenchTemplates())(
    'leaves the coding agent to init in %s',
    async (name) => {
      const { config } = parseConfig(
        await renderWorkbenchTemplate(name, 'acme'),
      );
      // init asks for the agent when the yml has none (#171); a shipped
      // template that names one would decide it for every team.
      const agents = (config.features ?? []).filter((f) =>
        /\/(claude-code|opencode|copilot):/.test(f.ref),
      );
      expect(agents).toEqual([]);
    },
  );

  it('renders the shipped discovery-atlassian template into a valid config', async () => {
    const text = await renderWorkbenchTemplate('discovery-atlassian', 'acme');
    const { config } = parseConfig(text);
    expect(config.name).toBe('acme');
    const refs = (config.features ?? []).map((f) => f.ref);
    expect(refs).toEqual([
      'ghcr.io/getmonoceros/monoceros-features/discovery-atlassian:1',
      'ghcr.io/getmonoceros/monoceros-features/agent-roles:1',
      'ghcr.io/getmonoceros/monoceros-features/atlassian:1',
    ]);
    // twg on its own: the lean shape the discovery chain expects.
    const atlassian = config.features?.[2];
    expect(atlassian?.options?.twg).toBe(true);
    expect(atlassian?.options?.rovodev).toBe(false);
    expect(atlassian?.options?.forge).toBe(false);
    // The technical brief reads the catalog from the docs MCP server.
    expect((config.mcpServers ?? []).map((s) => s.name)).toEqual([
      'monoceros-docs',
    ]);
  });

  it('renders the shipped discovery-workbook template with the Workbook and the roles', async () => {
    const text = await renderWorkbenchTemplate('discovery-workbook', 'acme');
    const { config } = parseConfig(text);
    // Minimal on purpose: the technical brief brings the stack and the code
    // host once it has decided them.
    expect((config.features ?? []).map((f) => f.ref)).toEqual([
      'ghcr.io/getmonoceros/monoceros-features/workbook:1',
      'ghcr.io/getmonoceros/monoceros-features/agent-roles:1',
    ]);
    expect(config.languages ?? []).toEqual([]);
    expect(config.services ?? []).toEqual([]);
    expect((config.mcpServers ?? []).map((s) => s.name)).toEqual([
      'monoceros-docs',
    ]);
  });
});

describe('init coding agent question', () => {
  let root: string;
  let monocerosHome: string;
  let templatesDir: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'monoceros-tpl-agent-'));
    monocerosHome = path.join(root, '.local');
    templatesDir = path.join(root, 'templates', 'workbenches');
    await writeTemplate(templatesDir, 'demo');
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const readYml = () =>
    readFile(path.join(monocerosHome, 'container-configs', 'acme.yml'), 'utf8');

  it('asks when the template has no agent, and adds the answer with its role lines', async () => {
    let offered: string[] = [];
    const asked: string[] = [];
    await runInit({
      name: 'acme',
      template: 'agent-github',
      monocerosHome,
      promptAgent: true,
      askAgents: async (choices) => {
        offered = choices.map((c) => c.selector);
        return ['claude'];
      },
      promptEnv: true,
      askEnvValue: async (c) => {
        asked.push(c.envVar);
        return '';
      },
      logger: silentLogger,
    });
    expect(offered).toEqual(['claude', 'copilot', 'opencode']);
    const { config } = parseConfig(await readYml());
    const refs = (config.features ?? []).map((f) => f.ref);
    expect(refs).toContain(
      'ghcr.io/getmonoceros/monoceros-features/claude-code:1',
    );
    const roles = (config.features ?? []).find((f) =>
      f.ref.includes('agent-roles'),
    );
    expect(roles?.roles?.planner?.['claude-code']).toEqual({
      model: '${AGENT_ROLES_CLAUDE_PLANNER_MODEL}',
      effort: '${AGENT_ROLES_CLAUDE_PLANNER_EFFORT}',
    });
    // The chosen agent's credential and role settings are asked with the rest.
    expect(asked).toContain('CLAUDE_CODE_API_KEY');
    expect(asked).toContain('AGENT_ROLES_CLAUDE_PLANNER_MODEL');
  });

  it('adds every agent picked', async () => {
    await runInit({
      name: 'acme',
      template: 'discovery-workbook',
      monocerosHome,
      yes: true,
      promptAgent: true,
      askAgents: async () => ['opencode', 'copilot'],
      logger: silentLogger,
    });
    const refs = (parseConfig(await readYml()).config.features ?? []).map(
      (f) => f.ref,
    );
    expect(refs).toEqual([
      'ghcr.io/getmonoceros/monoceros-features/workbook:1',
      'ghcr.io/getmonoceros/monoceros-features/agent-roles:1',
      'ghcr.io/getmonoceros/monoceros-features/opencode:1',
      'ghcr.io/getmonoceros/monoceros-features/copilot:1',
    ]);
  });

  it('does not ask when the template carries an agent', async () => {
    let askedAgent = false;
    await runInit({
      name: 'acme',
      template: 'demo',
      monocerosHome,
      templatesDir,
      yes: true,
      promptAgent: true,
      askAgents: async () => {
        askedAgent = true;
        return [];
      },
      logger: silentLogger,
    });
    expect(askedAgent).toBe(false);
  });

  it('takes --with-features as the answer', async () => {
    let askedAgent = false;
    await runInit({
      name: 'acme',
      template: 'discovery-workbook',
      features: ['opencode'],
      monocerosHome,
      yes: true,
      promptAgent: true,
      askAgents: async () => {
        askedAgent = true;
        return [];
      },
      logger: silentLogger,
    });
    expect(askedAgent).toBe(false);
  });

  it('asks nothing without a terminal and says how to add one', async () => {
    const info: string[] = [];
    await runInit({
      name: 'acme',
      template: 'discovery-workbook',
      monocerosHome,
      promptAgent: false,
      askAgents: async () => {
        throw new Error('must not ask');
      },
      yes: true,
      logger: { success: () => {}, info: (m) => info.push(m) },
    });
    const hint = info.find((m) => m.includes('no coding agent'));
    expect(hint).toContain('monoceros add-feature acme claude');
    expect(hint).toContain('monoceros add-feature acme opencode');
    expect(hint).toContain('monoceros add-feature acme copilot');
  });

  it('leaves the workbench without an agent when the answer is empty', async () => {
    await runInit({
      name: 'acme',
      template: 'discovery-workbook',
      monocerosHome,
      yes: true,
      promptAgent: true,
      askAgents: async () => [],
      logger: silentLogger,
    });
    const refs = (parseConfig(await readYml()).config.features ?? []).map(
      (f) => f.ref,
    );
    expect(refs).toEqual([
      'ghcr.io/getmonoceros/monoceros-features/workbook:1',
      'ghcr.io/getmonoceros/monoceros-features/agent-roles:1',
    ]);
  });
});

describe('init env prompt', () => {
  let root: string;
  let monocerosHome: string;
  let templatesDir: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'monoceros-tpl-env-'));
    monocerosHome = path.join(root, '.local');
    templatesDir = path.join(root, 'templates', 'workbenches');
    await writeTemplate(templatesDir, 'demo');
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('asks for the ${VAR} values the yml references and writes the answers', async () => {
    const asked: string[] = [];
    await runInit({
      name: 'acme',
      template: 'demo',
      monocerosHome,
      templatesDir,
      promptEnv: true,
      askEnvValue: async (c) => {
        asked.push(c.envVar);
        return 'sk-test';
      },
      logger: silentLogger,
    });
    expect(asked).toEqual(['CLAUDE_CODE_API_KEY']);
    const env = await readFile(
      path.join(monocerosHome, 'container-configs', 'acme.env'),
      'utf8',
    );
    expect(env).toContain('CLAUDE_CODE_API_KEY=sk-test');
  });

  it('leaves the key blank when the answer is empty', async () => {
    await runInit({
      name: 'acme',
      template: 'demo',
      monocerosHome,
      templatesDir,
      promptEnv: true,
      askEnvValue: async () => '',
      logger: silentLogger,
    });
    const env = await readFile(
      path.join(monocerosHome, 'container-configs', 'acme.env'),
      'utf8',
    );
    expect(env).toContain('CLAUDE_CODE_API_KEY=');
    expect(env).not.toMatch(/CLAUDE_CODE_API_KEY=\S/);
  });

  it('asks for a plain init too, with no template in sight', async () => {
    const asked: string[] = [];
    await runInit({
      name: 'plain',
      features: ['claude'],
      monocerosHome,
      promptEnv: true,
      askEnvValue: async (c) => {
        asked.push(c.envVar);
        return '';
      },
      logger: silentLogger,
    });
    expect(asked).toContain('CLAUDE_CODE_API_KEY');
  });

  it('asks twg only for what twg reads, and nothing monoceros-config.env holds', async () => {
    await mkdir(monocerosHome, { recursive: true });
    await writeFile(
      path.join(monocerosHome, 'monoceros-config.env'),
      'ATLASSIAN_EMAIL=me@acme.com\n',
    );
    const asked: string[] = [];
    await runInit({
      name: 'plain',
      features: ['atlassian/twg'],
      monocerosHome,
      promptEnv: true,
      askEnvValue: async (c) => {
        asked.push(c.envVar);
        return '';
      },
      logger: silentLogger,
    });
    expect(asked).toEqual([
      'ATLASSIAN_INSTANCE',
      'ATLASSIAN_API_TOKEN',
      'ATLASSIAN_BITBUCKET_TOKEN',
    ]);
  });

  it('asks for a credential an added component brought in, in the same block', async () => {
    const asked: string[] = [];
    await runInit({
      name: 'acme',
      template: 'demo',
      // A repo pulls in the provider's CLI feature, which has a token of its
      // own. That `add-*` seeds the key but must not ask for it itself: its
      // question would land before init has said what it is asking for, with
      // the rest arriving afterwards. One block, one order.
      withRepo: ['https://github.com/acme/app.git'],
      monocerosHome,
      templatesDir,
      promptEnv: true,
      askEnvValue: async (c) => {
        asked.push(c.envVar);
        return c.envVar === 'GITHUB_API_TOKEN' ? 'ghp_test' : '';
      },
      logger: silentLogger,
    });
    expect(asked).toContain('CLAUDE_CODE_API_KEY');
    expect(asked).toContain('GITHUB_API_TOKEN');
    const env = await readFile(
      path.join(monocerosHome, 'container-configs', 'acme.env'),
      'utf8',
    );
    expect(env).toContain('GITHUB_API_TOKEN=ghp_test');
  });

  it('asks for an MCP server credential, from --with-mcp-servers and from a template', async () => {
    const asked: { envVar: string; feature: string }[] = [];
    const ask = async (c: { envVar: string; feature: string }) => {
      asked.push({ envVar: c.envVar, feature: c.feature });
      return c.envVar === 'CONTEXT7_API_KEY' ? 'ctx7-test' : '';
    };
    await runInit({
      name: 'plain',
      mcpServers: ['context7'],
      monocerosHome,
      promptEnv: true,
      askEnvValue: ask,
      logger: silentLogger,
    });
    await writeMcpTemplate(monocerosHome);
    await runInit({
      name: 'fromtpl',
      template: 'withmcp',
      monocerosHome,
      templatesDir,
      promptEnv: true,
      askEnvValue: ask,
      logger: silentLogger,
    });
    expect(asked).toEqual([
      { envVar: 'CONTEXT7_API_KEY', feature: 'Context7' },
      { envVar: 'CONTEXT7_API_KEY', feature: 'Context7' },
    ]);
    for (const name of ['plain', 'fromtpl']) {
      const env = await readFile(
        path.join(monocerosHome, 'container-configs', `${name}.env`),
        'utf8',
      );
      expect(env).toContain('CONTEXT7_API_KEY=ctx7-test');
    }
  });

  it('asks nothing under --yes', async () => {
    let asked = 0;
    await runInit({
      name: 'acme',
      template: 'demo',
      monocerosHome,
      templatesDir,
      yes: true,
      askEnvValue: async () => {
        asked += 1;
        return 'x';
      },
      logger: silentLogger,
    });
    expect(asked).toBe(0);
  });
});

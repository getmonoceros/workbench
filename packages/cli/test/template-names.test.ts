import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseConfig, readConfig } from '../src/config/io.js';
import { readEnvFile } from '../src/config/env-file.js';
import { SERVICE_CATALOG, knownServices } from '../src/create/catalog.js';
import { runInit } from '../src/init/index.js';
import { expandTemplateNames } from '../src/init/template-names.js';
import {
  listWorkbenchTemplates,
  projectWorkbenchTemplate,
  readWorkbenchTemplates,
} from '../src/init/templates.js';
import { loadDescriptorCatalog } from '../src/catalog/load.js';
import { runSync } from '../src/sync/index.js';
import { workbenchTemplatesDir } from '../src/config/paths.js';

const HEAD =
  'schemaVersion: 1\nname: __MONOCEROS_NAME__\nruntimeVersion: __MONOCEROS_RUNTIME_VERSION__\n';
const FEATURES = 'ghcr.io/getmonoceros/monoceros-features';
const silent = { info: () => {}, success: () => {}, warn: () => {} };

let home: string;

beforeEach(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), 'mono-names-'));
  await fs.mkdir(path.join(home, 'container-configs'), { recursive: true });
  await fs.mkdir(path.join(home, 'templates', 'workbenches'), {
    recursive: true,
  });
});

afterEach(async () => {
  await fs.rm(home, { recursive: true, force: true });
});

const config = (file: string) => path.join(home, 'container-configs', file);

async function template(name: string, body: string): Promise<void> {
  await fs.writeFile(
    path.join(home, 'templates', 'workbenches', `${name}.yml`),
    HEAD + body,
  );
}

async function init(name: string, from: string) {
  await runInit({
    name,
    template: from,
    monocerosHome: home,
    yes: true,
    logger: silent,
  });
  return (await readConfig(config(`${name}.yml`))).config;
}

/** An existing workbench with nothing but Claude Code, brought to `from`. */
async function sync(name: string, from: string, log: string[] = []) {
  await fs.writeFile(
    config(`${name}.yml`),
    `schemaVersion: 1\nname: ${name}\nfeatures:\n  - ref: ${FEATURES}/claude-code:1\n`,
  );
  await runSync({
    name,
    template: from,
    monocerosHome: home,
    yes: true,
    logger: { ...silent, info: (m) => log.push(m) },
  });
  return (await readConfig(config(`${name}.yml`))).config;
}

const env = (name: string) => readEnvFile(config(`${name}.env`));

describe('a template that names its components', () => {
  const NAMED = `services:
  - name: postgres
  - name: mailpit
features:
  - ref: browser
  - ref: agent-roles
mcpServers:
  - name: context7
routing:
  ports: [3000]
`;

  it('gives init the complete entries, in the order of the template', async () => {
    await template('team', NAMED);
    const cfg = await init('acme', 'team');
    expect(cfg.services.map((s) => s.name)).toEqual(['postgres', 'mailpit']);
    expect(cfg.services[0]).toMatchObject({
      ref: `postgres@${SERVICE_CATALOG['postgres']!.version}`,
      image: SERVICE_CATALOG['postgres']!.image,
      port: 5432,
    });
    expect(cfg.services[0]!.healthcheck).toBeDefined();
    expect(cfg.features.map((f) => f.ref)).toEqual([
      `${FEATURES}/browser:1`,
      `${FEATURES}/agent-roles:1`,
    ]);
    expect(cfg.mcpServers[0]!.options).toMatchObject({
      apiKey: '${CONTEXT7_API_KEY}',
    });
    expect(env('acme')).toMatchObject({
      POSTGRES_PASSWORD: 'monoceros',
      CONTEXT7_API_KEY: '',
    });
  });

  it('gives sync the same entries', async () => {
    await template('team', NAMED);
    const fresh = await init('fresh', 'team');
    const synced = await sync('acme', 'team');
    expect(synced.services).toEqual(fresh.services);
    expect(synced.mcpServers).toEqual(fresh.mcpServers);
    expect(synced.features.map((f) => f.ref)).toEqual([
      `${FEATURES}/claude-code:1`,
      ...fresh.features.map((f) => f.ref),
    ]);
    // The second run has nothing left to do.
    await expect(
      runSync({ name: 'acme', monocerosHome: home, logger: silent }),
    ).resolves.toEqual({ status: 'no-change' });
  });

  it('gives agent-roles its lines for the agents the workbench has', async () => {
    await template('team', NAMED);
    const cfg = await sync('acme', 'team');
    const roles = cfg.features.find((f) =>
      f.ref.includes('agent-roles'),
    )!.roles;
    expect(roles?.planner?.['claude-code']?.model).toBe(
      '${AGENT_ROLES_CLAUDE_PLANNER_MODEL}',
    );
    expect('AGENT_ROLES_CLAUDE_PLANNER_MODEL' in env('acme')).toBe(true);
  });

  it("keeps the template's options, plugins and comments", async () => {
    const out = await expandTemplateNames(
      `schemaVersion: 1
name: acme
features:
  - ref: browser
  # Everyone confirms.
  - ref: claude
    options:
      permissionMode: confirm
    plugins:
      - url: https://github.com/acme/plugins.git
        enable: [acme]
`,
      'acme',
    );
    const claude = parseConfig(out).config.features[1]!;
    expect(claude.options).toEqual({
      permissionMode: 'confirm',
      apiKey: '${CLAUDE_CODE_API_KEY}',
    });
    expect(claude.plugins?.[0]?.enable).toEqual(['acme']);
    expect(out).toContain('# Everyone confirms.');
    expect(out).not.toContain('# plugins:');
  });

  it('merges two sub-tools of one feature', async () => {
    const out = await expandTemplateNames(
      'schemaVersion: 1\nname: acme\nfeatures:\n  - ref: atlassian/twg\n  - ref: atlassian/forge\n',
      'acme',
    );
    const { features } = parseConfig(out).config;
    expect(features).toHaveLength(1);
    expect(features[0]!.options).toMatchObject({ twg: true, forge: true });
  });

  it('fails on a name the catalog does not have, and names the template', async () => {
    await template('svc', 'services:\n  - name: nosuch\n');
    await template('feat', 'features:\n  - ref: nosuch\n');
    await expect(init('a', 'svc')).rejects.toThrow(
      /svc\.yml: The service 'nosuch' has no image/,
    );
    await expect(init('b', 'feat')).rejects.toThrow(
      /feat\.yml: Unknown feature: "nosuch"/,
    );
    await expect(fs.access(config('a.yml'))).rejects.toThrow();
  });

  it('lists its contents', async () => {
    await template('team', NAMED);
    const [team] = await readWorkbenchTemplates([
      { dir: path.join(home, 'templates', 'workbenches'), local: true },
    ]);
    expect(
      projectWorkbenchTemplate(team!, await loadDescriptorCatalog()),
    ).toMatchObject({
      services: ['postgres@1', 'mailpit@1'],
      features: [{ name: 'browser' }, { name: 'agent-roles' }],
      mcpServers: ['context7'],
    });
  });

  it('leaves every shipped template byte for byte', async () => {
    for (const name of listWorkbenchTemplates({ monocerosHome: home })) {
      const text = await fs.readFile(
        path.join(workbenchTemplatesDir(), `${name}.yml`),
        'utf8',
      );
      expect(await expandTemplateNames(text, 'acme'), name).toBe(text);
    }
  });
});

describe('the env file after a sync', () => {
  it.each(knownServices())(
    'holds for %s what init writes, and no connection placeholder',
    async (service) => {
      await template('one', `services:\n  - name: ${service}\n`);
      await init('fresh', 'one');
      const log: string[] = [];
      await sync('acme', 'one', log);
      expect(env('acme')).toEqual(env('fresh'));
      expect(env('acme')).not.toHaveProperty('host');
      expect(env('acme')).not.toHaveProperty('port');
      const defaults = SERVICE_CATALOG[service]!.env ?? {};
      expect(env('acme')).toMatchObject(defaults);
      const blank = Object.entries(env('acme')).filter(([, v]) => v === '');
      expect(log.some((l) => l.includes('fill in the values'))).toBe(
        blank.length > 0,
      );
    },
  );

  it('keeps a value the builder has set', async () => {
    await fs.writeFile(config('acme.env'), 'POSTGRES_PASSWORD=mine\n');
    await template('one', 'services:\n  - name: postgres\n');
    await sync('acme', 'one');
    expect(env('acme')).toMatchObject({
      POSTGRES_PASSWORD: 'mine',
      POSTGRES_USER: 'monoceros',
    });
  });

  it('does not ask for a value monoceros-config.env has', async () => {
    await fs.writeFile(
      path.join(home, 'monoceros-config.env'),
      'CONTEXT7_API_KEY=shared\n',
    );
    await template('one', 'mcpServers:\n  - name: context7\n');
    const log: string[] = [];
    await sync('acme', 'one', log);
    expect(log.join('\n')).not.toContain('CONTEXT7_API_KEY');
  });
});

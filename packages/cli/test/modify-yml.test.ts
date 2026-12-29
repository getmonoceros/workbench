import { consola } from 'consola';
import { promises as fs, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  runAddAptPackages,
  runAddFeature,
  runAddFromUrl,
  runAddLanguage,
  runAddMcpServer,
  runAddPort,
  runAddRepo,
  runAddService,
  runRemoveAptPackages,
  runRemoveFeature,
  runRemoveFromUrl,
  runRemoveLanguage,
  runRemoveMcpServer,
  runRemovePort,
  runRemoveRepo,
  runRemoveService,
} from '../src/modify/index.js';
import { parseConfig } from '../src/config/index.js';
import { solutionConfigToCreateOptions } from '../src/config/transform.js';
import { serviceConnectionEnv } from '../src/create/catalog.js';

const silentLogger = {
  info: () => {},
  success: () => {},
  warn: () => {},
};

// Stub the docker exec the proxy module reaches for in runAddPort /
// runRemovePort. Reports "everything exists and is running" so the
// happy paths don't actually spawn a docker process during yml-only
// unit tests. Returning OK with empty stdout from `network inspect`
// makes maybeStopProxy see an empty network and proceed through its
// rm calls — also OK-stubbed.
const noopProxyDocker = async () => ({
  stdout: 'true\n',
  stderr: '',
  exitCode: 0,
});

// Stub the docker exec runAddRepo uses to look up a running container
// for the on-the-fly-clone path. Empty stdout makes
// `findRunningContainerByLocalFolder` see no match, so the flow exits
// through the "container not running" branch without spawning a real
// `docker ps`. Default-applied on `baseOpts` so every test (notably
// the runAddRepo cases that don't exercise the on-the-fly flow) stays
// off the host docker daemon and out of the CI timeout window.
const noopContainerLookupDocker = async () => ({
  stdout: '',
  stderr: '',
  exitCode: 0,
});

const baseOpts = {
  logger: silentLogger,
  output: () => {},
  containerLookupDocker: noopContainerLookupDocker,
};

const portOpts = { ...baseOpts, proxyDocker: noopProxyDocker };

describe('add-*/remove-* against the yml', () => {
  let home: string;

  beforeEach(async () => {
    home = mkdtempSync(path.join(tmpdir(), 'monoceros-modify-'));
    await mkdir(path.join(home, 'container-configs'), { recursive: true });
  });

  afterEach(() => {
    if (home && existsSync(home))
      rmSync(home, { recursive: true, force: true });
  });

  async function writeYml(name: string, yml: string): Promise<void> {
    await writeFile(path.join(home, 'container-configs', `${name}.yml`), yml);
  }
  async function ymlOf(name: string): Promise<string> {
    return fs.readFile(
      path.join(home, 'container-configs', `${name}.yml`),
      'utf8',
    );
  }

  // ─── add-* ────────────────────────────────────────────────────────

  it('runAddMcpServer writes the connector entry and seeds its credential', async () => {
    await writeYml('mcpd', 'schemaVersion: 1\nname: mcpd\n');
    const result = await runAddMcpServer({
      ...baseOpts,
      name: 'mcpd',
      connector: 'context7',
      monocerosHome: home,
    });
    expect(result.status).toBe('updated');
    const parsed = parseConfig(await ymlOf('mcpd'));
    expect(parsed.config.mcpServers).toEqual([
      { name: 'context7', options: { apiKey: '${CONTEXT7_API_KEY}' } },
    ]);
    const env = await fs.readFile(
      path.join(home, 'container-configs', 'mcpd.env'),
      'utf8',
    );
    expect(env).toContain('CONTEXT7_API_KEY=');
  });

  it('runAddMcpServer separates entries with a blank line, never a whitespace-only one', async () => {
    await writeYml('mcpd', 'schemaVersion: 1\nname: mcpd\n');
    for (const connector of ['context7', 'monoceros-docs']) {
      await runAddMcpServer({
        ...baseOpts,
        name: 'mcpd',
        connector,
        monocerosHome: home,
      });
    }
    const yml = await ymlOf('mcpd');
    expect(yml).not.toMatch(/^[ \t]+$/m);
    expect(yml).toMatch(/^mcpServers:\n {2}#/m);
    expect(yml).toMatch(
      /\n\n {2}# .*\n(?: {2}#.*\n)* {2}- name: monoceros-docs/,
    );
  });

  it('runAddFeature discovery-atlassian brings the monoceros-docs MCP server along', async () => {
    await writeYml('disco', 'schemaVersion: 1\nname: disco\n');
    const infos: string[] = [];
    await runAddFeature({
      ...baseOpts,
      logger: { ...silentLogger, info: (m: string) => infos.push(m) },
      name: 'disco',
      ref: 'discovery-atlassian',
      monocerosHome: home,
    });
    const parsed = parseConfig(await ymlOf('disco'));
    expect(parsed.config.mcpServers).toEqual([{ name: 'monoceros-docs' }]);
    expect(infos.join('\n')).toContain(
      'Also registered the monoceros-docs MCP server',
    );
  });

  it('runAddFeature workbook brings the monoceros-docs MCP server along', async () => {
    await writeYml('wb', 'schemaVersion: 1\nname: wb\n');
    const infos: string[] = [];
    await runAddFeature({
      ...baseOpts,
      logger: { ...silentLogger, info: (m: string) => infos.push(m) },
      name: 'wb',
      ref: 'workbook',
      monocerosHome: home,
    });
    const parsed = parseConfig(await ymlOf('wb'));
    expect(parsed.config.mcpServers).toEqual([{ name: 'monoceros-docs' }]);
    expect(infos.join('\n')).toContain(
      'Also registered the monoceros-docs MCP server',
    );
  });

  it('runAddFeature discovery-atlassian keeps a docs server registered by URL', async () => {
    await writeYml(
      'disco',
      [
        'schemaVersion: 1',
        'name: disco',
        'mcpServers:',
        '  - name: docs',
        '    transport: http',
        '    url: https://mcp.getmonoceros.build/mcp',
        '',
      ].join('\n'),
    );
    await runAddFeature({
      ...baseOpts,
      name: 'disco',
      ref: 'discovery-atlassian',
      monocerosHome: home,
    });
    const parsed = parseConfig(await ymlOf('disco'));
    expect(parsed.config.mcpServers?.map((s) => s.name)).toEqual(['docs']);
  });

  it('runAddMcpServer keeps the builder’s notes and is idempotent', async () => {
    await writeYml('mcpd', '# my notes\nschemaVersion: 1\nname: mcpd\n');
    await runAddMcpServer({
      ...baseOpts,
      name: 'mcpd',
      connector: 'context7',
      monocerosHome: home,
    });
    const again = await runAddMcpServer({
      ...baseOpts,
      name: 'mcpd',
      connector: 'context7',
      monocerosHome: home,
    });
    expect(again.status).toBe('no-change');
    expect(await ymlOf('mcpd')).toContain('# my notes');
  });

  it('runAddMcpServer refuses to silently rewrite different options', async () => {
    await writeYml(
      'mcpd',
      [
        'schemaVersion: 1',
        'name: mcpd',
        'mcpServers:',
        '  - name: context7',
        '    options:',
        '      apiKey: mine-by-hand',
        '',
      ].join('\n'),
    );
    await expect(
      runAddMcpServer({
        ...baseOpts,
        name: 'mcpd',
        connector: 'context7',
        monocerosHome: home,
      }),
    ).rejects.toThrow(/already configured with different options/);
  });

  it('runAddMcpServer rejects an unknown connector and points at the inline form', async () => {
    await writeYml('mcpd', 'schemaVersion: 1\nname: mcpd\n');
    await expect(
      runAddMcpServer({
        ...baseOpts,
        name: 'mcpd',
        connector: 'ghost',
        monocerosHome: home,
      }),
    ).rejects.toThrow(/Unknown MCP server[\s\S]*its own definition/);
  });

  it('runRemoveMcpServer drops an entry and prunes the key', async () => {
    await writeYml(
      'mcpd',
      [
        'schemaVersion: 1',
        'name: mcpd',
        'mcpServers:',
        '  - name: context7',
        '',
      ].join('\n'),
    );
    const result = await runRemoveMcpServer({
      ...baseOpts,
      name: 'mcpd',
      connector: 'context7',
      monocerosHome: home,
    });
    expect(result.status).toBe('updated');
    const yml = await ymlOf('mcpd');
    expect(yml).not.toContain('mcpServers:');
    expect(parseConfig(yml).config.mcpServers).toEqual([]);
  });

  it('runRemoveMcpServer removes a hand-written inline server too', async () => {
    await writeYml(
      'mcpd',
      [
        'schemaVersion: 1',
        'name: mcpd',
        'mcpServers:',
        '  - name: notion',
        '    transport: stdio',
        '    command: npx',
        '  - name: context7',
        '',
      ].join('\n'),
    );
    const result = await runRemoveMcpServer({
      ...baseOpts,
      name: 'mcpd',
      connector: 'notion',
      monocerosHome: home,
    });
    expect(result.status).toBe('updated');
    expect(parseConfig(await ymlOf('mcpd')).config.mcpServers).toEqual([
      { name: 'context7' },
    ]);
  });

  it('runRemoveMcpServer on an absent entry is a no-op', async () => {
    await writeYml('mcpd', 'schemaVersion: 1\nname: mcpd\n');
    const result = await runRemoveMcpServer({
      ...baseOpts,
      name: 'mcpd',
      connector: 'context7',
      monocerosHome: home,
    });
    expect(result.status).toBe('no-change');
  });

  it('runAddLanguage appends and preserves the comment block', async () => {
    await writeYml('demo', '# my notes\nschemaVersion: 1\nname: demo\n');
    const result = await runAddLanguage({
      ...baseOpts,
      name: 'demo',
      language: 'python',
      monocerosHome: home,
    });
    expect(result.status).toBe('updated');
    const yml = await ymlOf('demo');
    expect(yml).toContain('# my notes');
    expect(yml).toContain('languages:');
    // node-less language with no surface:yml options → bare string, but the
    // default version is surfaced inline (matches init).
    expect(yml).toContain('- python:latest');
  });

  it.each([
    ['1.12.0', '- node:22'],
    ['1.13.0', '- node:26'],
  ])(
    'runAddLanguage writes the node that runtime %s ships (ADR 0077)',
    async (runtime, line) => {
      await writeYml(
        'demo',
        `schemaVersion: 1\nruntimeVersion: ${runtime}\nname: demo\n`,
      );
      await runAddLanguage({
        ...baseOpts,
        name: 'demo',
        language: 'node',
        monocerosHome: home,
      });
      expect(await ymlOf('demo')).toContain(line);
    },
  );

  it('runAddLanguage surfaces the object form for a language with yml options (java)', async () => {
    await writeYml('jdemo', 'schemaVersion: 1\nname: jdemo\n');
    const result = await runAddLanguage({
      ...baseOpts,
      name: 'jdemo',
      language: 'java:21',
      monocerosHome: home,
    });
    expect(result.status).toBe('updated');
    const parsed = parseConfig(await ymlOf('jdemo'));
    // Same object form `init` produces — version inline + surface:yml options.
    expect(parsed.config.languages).toEqual([
      { java: { version: '21', installMaven: true, installGradle: true } },
    ]);
  });

  it('runAddLanguage is idempotent by language name (java vs java:21)', async () => {
    await writeYml(
      'idem',
      'schemaVersion: 1\nname: idem\nlanguages:\n  - java:17\n',
    );
    const result = await runAddLanguage({
      ...baseOpts,
      name: 'idem',
      language: 'java',
      monocerosHome: home,
    });
    // java already present (as java:17) → no-op, the existing pin is kept.
    expect(result.status).toBe('no-change');
    expect(parseConfig(await ymlOf('idem')).config.languages).toEqual([
      'java:17',
    ]);
  });

  describe('runAddLanguage with a version for a language that is there', () => {
    const add = (language: string) =>
      runAddLanguage({
        ...baseOpts,
        name: 'repin',
        language,
        monocerosHome: home,
      });
    const yml = (...entry: string[]) =>
      [
        'schemaVersion: 1',
        'name: repin',
        'languages:',
        '  # keep me',
        ...entry,
        '  - go:latest',
        '',
      ].join('\n');

    it.each([
      ['node:26', ['  - node:22 # why'], ['  - node:26 # why']],
      ['node:26', ['  - node'], ['  - node:26']],
      [
        'java:21',
        ['  - java:', '      version: 17 # LTS', '      installMaven: false'],
        ['  - java:', '      version: 21 # LTS', '      installMaven: false'],
      ],
      [
        'java:21',
        ['  - java:', '      installMaven: false'],
        ['  - java:', '      installMaven: false', '      version: 21'],
      ],
      [
        'python:3.10',
        ['  - python:', '      version: "3.9"'],
        ['  - python:', '      version: "3.10"'],
      ],
    ])('%s changes only the version', async (spec, before, after) => {
      await writeYml('repin', yml(...before));
      expect((await add(spec)).status).toBe('updated');
      expect(await ymlOf('repin')).toBe(yml(...after));
      expect((await add(spec)).status).toBe('no-change');
    });
  });

  it('runAddService expands a curated name into a full object block', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    const result = await runAddService({
      ...baseOpts,
      name: 'demo',
      service: 'postgres',
      monocerosHome: home,
    });
    expect(result.status).toBe('updated');
    const yml = await ymlOf('demo');
    expect(yml).toContain('- name: postgres');
    expect(yml).toContain('image: postgres:18');
    expect(yml).toContain('port: 5432');
    // env renders as ${VAR} placeholders; the literal dev-defaults are
    // seeded into <name>.env instead of baked into the shareable yml.
    expect(yml).toContain('POSTGRES_USER: ${POSTGRES_USER}');
    expect(yml).toContain('- data:/var/lib/postgresql');
    // No `restart:` policy on curated services (issue #19) so the whole
    // compose group stays down after a Docker/host restart until `start`.
    expect(yml).not.toContain('restart:');
    expect(yml).toMatch(/healthcheck:/);
    const env = await fs.readFile(
      path.join(home, 'container-configs', 'demo.env'),
      'utf8',
    );
    expect(env).toContain('POSTGRES_USER=monoceros');
    expect(env).toContain('POSTGRES_PASSWORD=monoceros');
    expect(env).toContain('POSTGRES_DB=monoceros');
    // The same header `init` writes above a curated service: what it is, then
    // the page. Twenty lines of env, volumes and healthcheck follow it, and
    // none of them say where the options are documented.
    expect(yml).toMatch(
      /^\s*# PostgreSQL: Relational database with seeded dev/m,
    );
    expect(yml).toMatch(
      /^\s*# https:\/\/getmonoceros\.build\/docs\/services\/postgres\/$/m,
    );
  });

  it('runAddService points a renamed service at its catalog page, and a custom image at none', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    await runAddService({
      ...baseOpts,
      name: 'demo',
      service: 'postgres',
      as: 'pg-analytics',
      monocerosHome: home,
    });
    await runAddService({
      ...baseOpts,
      name: 'demo',
      service: 'rustfs/rustfs:latest',
      monocerosHome: home,
    });
    const yml = await ymlOf('demo');
    // Two postgres services under different names are documented by the one
    // postgres page, so the link follows the catalog name and not `--as`.
    expect(yml).toMatch(
      /^\s*# https:\/\/getmonoceros\.build\/docs\/services\/postgres\/$/m,
    );
    expect(yml).not.toMatch(/docs\/services\/pg-analytics/);
    // A custom image has no page. It carries the field scaffold instead.
    expect(yml).not.toMatch(/docs\/services\/rustfs/);
    expect(yml).toContain('image: rustfs/rustfs:latest');
  });

  it('runAddService scaffolds a connectionEnv block for a custom image that reaches the workspace once uncommented', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    await runAddService({
      ...baseOpts,
      name: 'demo',
      service: 'confluentinc/cp-kafka:7.7.0',
      monocerosHome: home,
    });
    const yml = await ymlOf('demo');
    // The comment names the prefix the workspace will see, and the env: note
    // says why `${host}` under env: can't work.
    expect(yml).toContain('# connectionEnv:');
    expect(yml).toContain('exported into the workspace as CP_KAFKA_<KEY>');
    expect(yml).toMatch(/\$\{host\} \/ \$\{port\} do not work here/);
    // What the builder does with it: uncomment port, env and connectionEnv.
    const uncommented = yml
      .replace('# port: 8080', 'port: 9092')
      .replace('# env:', 'env:')
      .replace('#   KEY: ${SOME_VAR}', '  KEY: kafka')
      .replace('# connectionEnv:', 'connectionEnv:')
      .replace(/# {3}(HOST|PORT|USER): /g, '  $1: ');
    const opts = solutionConfigToCreateOptions(parseConfig(uncommented).config);
    expect(serviceConnectionEnv(opts.services)).toEqual({
      CP_KAFKA_HOST: 'cp-kafka',
      CP_KAFKA_PORT: '9092',
      CP_KAFKA_USER: 'kafka',
    });
  });

  it('runAddService keycloak: deferred command + commented volumes scaffold (ADR 0025)', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    const result = await runAddService({
      ...baseOpts,
      name: 'demo',
      service: 'keycloak',
      monocerosHome: home,
    });
    expect(result.status).toBe('updated');
    const yml = await ymlOf('demo');
    expect(yml).toContain('- name: keycloak');
    expect(yml).toContain(
      'command: start-dev --import-realm --proxy-headers=xforwarded',
    );
    // The example volumes ride as a COMMENTED scaffold — the `volumes:` key
    // is commented too, because an active but empty `volumes:` parses to
    // null and apply rejects it.
    expect(yml).toMatch(/#\s*volumes:/);
    expect(yml).toContain('/opt/keycloak/data/import/<realm>-realm.json:ro');
    expect(yml).toContain('/opt/keycloak/data/import/<realm>-users-0.json:ro');
    expect(yml).toContain('/opt/keycloak/themes/<app>');
    // No active (null) volumes key leaked in — the yml still validates.
    const { validateConfig } = await import('../src/config/schema.js');
    const { parse } = await import('yaml');
    expect(() => validateConfig(parse(yml))).not.toThrow();
  });

  it('runAddService scaffolds a custom image with name + commented hints', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    const result = await runAddService({
      ...baseOpts,
      name: 'demo',
      service: 'rustfs/rustfs:latest',
      monocerosHome: home,
    });
    expect(result.status).toBe('updated');
    const yml = await ymlOf('demo');
    // active fields
    expect(yml).toContain('- name: rustfs');
    expect(yml).toContain('image: rustfs/rustfs:latest');
    // commented scaffold survives the AST round-trip
    expect(yml).toMatch(/#\s*port:/);
    expect(yml).toMatch(/#\s*env:/);
    // the yml still validates (custom service = name + image is enough)
    const { validateConfig } = await import('../src/config/schema.js');
    const { parse } = await import('yaml');
    expect(() => validateConfig(parse(yml))).not.toThrow();
  });

  it('runAddService --as adds the same curated image twice under distinct names', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    await runAddService({
      ...baseOpts,
      name: 'demo',
      service: 'postgres',
      as: 'postgres-app',
      monocerosHome: home,
    });
    const second = await runAddService({
      ...baseOpts,
      name: 'demo',
      service: 'postgres',
      as: 'postgres-analytics',
      monocerosHome: home,
    });
    expect(second.status).toBe('updated');
    const yml = await ymlOf('demo');
    expect(yml).toContain('- name: postgres-app');
    expect(yml).toContain('- name: postgres-analytics');
    // both carry the expanded catalog block, neither keeps the bare
    // catalog name `postgres`
    expect(yml).not.toMatch(/- name: postgres$/m);
    expect(yml.match(/image: postgres:18/g)).toHaveLength(2);
    // Each instance must SERIALISE its own connectionEnv block, so the
    // templates travel through the yml and resolve per instance at apply.
    // (Regression: renderServiceObjectBody dropped connectionEnv, so a
    // renamed instance hit the catalog-by-name fallback, missed, and got
    // no connection env at all.) Drive the real apply pipeline:
    // parse → transform → serviceConnectionEnv.
    expect(yml.match(/connectionEnv:/g)).toHaveLength(2);
    const parsed = parseConfig(yml);
    const opts = solutionConfigToCreateOptions(parsed.config);
    const env = serviceConnectionEnv(opts.services);
    expect(env.POSTGRES_APP_URL).toContain('@postgres-app:5432/');
    expect(env.POSTGRES_ANALYTICS_URL).toContain('@postgres-analytics:5432/');
    expect(env.POSTGRES_APP_URL).not.toBe(env.POSTGRES_ANALYTICS_URL);
  });

  it('runAddService rejects an invalid --as name', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    await expect(
      runAddService({
        ...baseOpts,
        name: 'demo',
        service: 'postgres',
        as: 'Bad Name',
        monocerosHome: home,
      }),
    ).rejects.toThrow(/Invalid --as name/);
  });

  it('runAddService errors on a name collision with a different image', async () => {
    await writeYml(
      'demo',
      [
        'schemaVersion: 1',
        'name: demo',
        'services:',
        '  - name: rustfs',
        '    image: rustfs/rustfs:latest',
        '',
      ].join('\n'),
    );
    await expect(
      runAddService({
        ...baseOpts,
        name: 'demo',
        service: 'rustfs/rustfs:v2',
        monocerosHome: home,
      }),
    ).rejects.toThrow(/already exists with a different image/);
  });

  it('runAddService is a no-op when the service is already present', async () => {
    await writeYml(
      'demo',
      [
        'schemaVersion: 1',
        'name: demo',
        'services:',
        '  - name: postgres',
        '    image: postgres:18',
        '',
      ].join('\n'),
    );
    const result = await runAddService({
      ...baseOpts,
      name: 'demo',
      service: 'postgres',
      monocerosHome: home,
    });
    expect(result.status).toBe('no-change');
  });

  it('runAddAptPackages appends only the new packages and preserves inline comments', async () => {
    await writeYml(
      'demo',
      [
        'schemaVersion: 1',
        'name: demo',
        'aptPackages:',
        '  - make # build essential',
        '  - jq',
        '',
      ].join('\n'),
    );
    const result = await runAddAptPackages({
      ...baseOpts,
      name: 'demo',
      packages: ['jq', 'curl'],
      monocerosHome: home,
    });
    expect(result.status).toBe('updated');
    const yml = await ymlOf('demo');
    expect(yml).toContain('# build essential');
    expect(yml).toContain('- curl');
    expect(yml.match(/- jq\b/g)).toHaveLength(1);
  });

  it('runAddFromUrl appends to installUrls', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    await runAddFromUrl({
      ...baseOpts,
      name: 'demo',
      url: 'https://example.com/install',
      monocerosHome: home,
    });
    const yml = await ymlOf('demo');
    expect(yml).toContain('installUrls:');
    expect(yml).toContain('- https://example.com/install');
  });

  it('runAddFeature asks for the credentials it just seeded and writes them', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    const asked: string[] = [];
    await runAddFeature({
      ...baseOpts,
      name: 'demo',
      ref: 'atlassian',
      monocerosHome: home,
      promptEnv: true,
      askEnvValue: async (c) => {
        asked.push(c.envVar);
        return c.envVar === 'ATLASSIAN_INSTANCE' ? 'acme.atlassian.net' : '';
      },
    });
    // Same prompt as init, for the same reason: a key nobody sees becomes an
    // apply that fails on the first call inside the container.
    expect(asked).toContain('ATLASSIAN_INSTANCE');
    const env = await fs.readFile(
      path.join(home, 'container-configs', 'demo.env'),
      'utf8',
    );
    expect(env).toContain('ATLASSIAN_INSTANCE=acme.atlassian.net');
    expect(env).toMatch(/ATLASSIAN_EMAIL=\s*$/m);
  });

  it('runAddFeature asks nothing under --yes and still seeds the blank keys', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    let asked = 0;
    await runAddFeature({
      ...baseOpts,
      name: 'demo',
      ref: 'atlassian',
      monocerosHome: home,
      yes: true,
      askEnvValue: async () => {
        asked += 1;
        return 'x';
      },
    });
    expect(asked).toBe(0);
    const env = await fs.readFile(
      path.join(home, 'container-configs', 'demo.env'),
      'utf8',
    );
    expect(env).toContain('ATLASSIAN_INSTANCE=');
  });

  it('runAddFeature does not ask again for a key the builder already filled', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    const first = { ...baseOpts, name: 'demo', ref: 'atlassian' } as const;
    await runAddFeature({
      ...first,
      monocerosHome: home,
      promptEnv: true,
      askEnvValue: async () => 'acme.atlassian.net',
    });
    const asked: string[] = [];
    await runAddFeature({
      ...first,
      monocerosHome: home,
      promptEnv: true,
      askEnvValue: async (c) => {
        asked.push(c.envVar);
        return 'second';
      },
    });
    // Nothing new was seeded, so there is nothing to ask about.
    expect(asked).toEqual([]);
    const env = await fs.readFile(
      path.join(home, 'container-configs', 'demo.env'),
      'utf8',
    );
    expect(env).toContain('ATLASSIAN_INSTANCE=acme.atlassian.net');
  });

  // `add-feature atlassian/twg` asked for the Rovo Dev token, and for every
  // value the builder already keeps in monoceros-config.env.
  it('runAddFeature asks only what the added sub-tool reads and nothing already set', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    await fs.writeFile(
      path.join(home, 'monoceros-config.env'),
      'ATLASSIAN_EMAIL=me@acme.com\n',
    );
    const asked: string[] = [];
    await runAddFeature({
      ...baseOpts,
      name: 'demo',
      ref: 'atlassian/twg',
      monocerosHome: home,
      promptEnv: true,
      askEnvValue: async (c) => {
        asked.push(c.envVar);
        return '';
      },
    });
    expect(asked).toEqual([
      'ATLASSIAN_INSTANCE',
      'ATLASSIAN_API_TOKEN',
      'ATLASSIAN_BITBUCKET_TOKEN',
    ]);
    const yml = await ymlOf('demo');
    expect(yml).not.toContain('rovodevToken');

    // Switching Rovo Dev on later brings its token, and asks for it then.
    asked.length = 0;
    await runAddFeature({
      ...baseOpts,
      name: 'demo',
      ref: 'atlassian/rovodev',
      monocerosHome: home,
      promptEnv: true,
      askEnvValue: async (c) => {
        asked.push(c.envVar);
        return '';
      },
    });
    expect(asked).toEqual(['ATLASSIAN_ROVODEV_TOKEN']);

    // Forge reads neither the twg token nor the instance, only its own token.
    asked.length = 0;
    await runAddFeature({
      ...baseOpts,
      name: 'demo',
      ref: 'atlassian/forge',
      monocerosHome: home,
      promptEnv: true,
      askEnvValue: async (c) => {
        asked.push(c.envVar);
        return '';
      },
    });
    expect(asked).toEqual(['ATLASSIAN_FORGE_TOKEN']);
  });

  // The keys were already in the env file, so nothing was asked and the
  // builder never learned where a value for this workbench alone goes.
  it('runAddFeature names the env file even when there is nothing to ask', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    await fs.writeFile(
      path.join(home, 'container-configs', 'demo.env'),
      [
        'ATLASSIAN_INSTANCE=acme.atlassian.net',
        'ATLASSIAN_EMAIL=',
        'ATLASSIAN_API_TOKEN=',
        'ATLASSIAN_BITBUCKET_TOKEN=',
        '',
      ].join('\n'),
    );
    const infos: string[] = [];
    await runAddFeature({
      ...baseOpts,
      logger: { info: (m) => infos.push(m), success: () => {}, warn: () => {} },
      name: 'demo',
      ref: 'atlassian/twg',
      monocerosHome: home,
      promptEnv: true,
      askEnvValue: async () => {
        throw new Error('nothing new to ask');
      },
    });
    expect(
      infos.filter((m) => m.startsWith('To change any settings')),
    ).toHaveLength(1);
    expect(infos.at(-1)).toMatch(
      /^To change any settings for this workbench "demo", edit .*demo\.env\.$/,
    );
  });

  it('runAddFeature ships claude with the same commented plugins example as init', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    await runAddFeature({
      ...baseOpts,
      name: 'demo',
      ref: 'ghcr.io/getmonoceros/monoceros-features/claude-code:1',
      monocerosHome: home,
    });
    const yml = await ymlOf('demo');
    expect(yml).toContain('    # plugins:');
    expect(yml).toContain(
      '    #   - url: https://github.com/acme/claude-plugins.git',
    );
    expect(yml).toContain('    #       - acme-conventions');
    // The two entry points must not drift: whatever a builder sees after
    // `init --with-features` they must also see after `add-feature`.
    const uncommented = yml.replace(
      /^(\s*)# (plugins:| {2}- url:| {4}enable:| {6}- )/gm,
      '$1$2',
    );
    expect(
      parseConfig(uncommented).config.features[0]?.plugins?.[0]?.enable,
    ).toEqual(['acme-conventions']);
  });

  it('runAddFeature writes a structured entry with options', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    await runAddFeature({
      ...baseOpts,
      name: 'demo',
      ref: 'ghcr.io/devcontainers/features/docker-in-docker:2',
      options: { version: 'latest' },
      monocerosHome: home,
    });
    const yml = await ymlOf('demo');
    expect(yml).toContain(
      '- ref: ghcr.io/devcontainers/features/docker-in-docker:2',
    );
    expect(yml).toContain('options:');
    expect(yml).toContain('version: latest');
  });

  it('runAddFeature accepts a catalog short-name and pulls its default options', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    await runAddFeature({
      ...baseOpts,
      name: 'demo',
      ref: 'atlassian',
      monocerosHome: home,
    });
    const yml = await ymlOf('demo');
    expect(yml).toContain(
      '- ref: ghcr.io/getmonoceros/monoceros-features/atlassian:1',
    );
    expect(yml).toContain('rovodev: true');
    expect(yml).toContain('twg: true');
  });

  it('runAddFeature renders ${VAR} option hints and seeds them into <name>.env', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    await runAddFeature({
      ...baseOpts,
      name: 'demo',
      ref: 'atlassian',
      monocerosHome: home,
    });
    const yml = await ymlOf('demo');
    // ACTIVE ${VAR} placeholders in the options block (not commented)
    expect(yml).toMatch(/^\s+instance: \$\{ATLASSIAN_INSTANCE\}\s*$/m);
    expect(yml).toMatch(/^\s+apiToken: \$\{ATLASSIAN_API_TOKEN\}\s*$/m);
    expect(yml).toMatch(
      /^\s+bitbucketToken: \$\{ATLASSIAN_BITBUCKET_TOKEN\}\s*$/m,
    );
    expect(yml).not.toMatch(/#\s+apiToken:/);
    // …and the same vars seeded into the env file
    const env = await fs.readFile(
      path.join(home, 'container-configs', 'demo.env'),
      'utf8',
    );
    expect(env).toMatch(/^ATLASSIAN_INSTANCE=$/m);
    expect(env).toMatch(/^ATLASSIAN_EMAIL=$/m);
    expect(env).toMatch(/^ATLASSIAN_API_TOKEN=$/m);
    expect(env).toMatch(/^ATLASSIAN_BITBUCKET_TOKEN=$/m);
  });

  it('runAddFeature resolves a sub-component short-name (atlassian/twg)', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    await runAddFeature({
      ...baseOpts,
      name: 'demo',
      ref: 'atlassian/twg',
      monocerosHome: home,
    });
    const yml = await ymlOf('demo');
    expect(yml).toContain(
      '- ref: ghcr.io/getmonoceros/monoceros-features/atlassian:1',
    );
    // Sub-component's options-block opts out of rovodev, in to twg.
    expect(yml).toContain('rovodev: false');
    expect(yml).toContain('twg: true');
  });

  it('runAddFeature short-name + `--` options merges with overrides winning', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    await runAddFeature({
      ...baseOpts,
      name: 'demo',
      ref: 'atlassian',
      options: { rovodev: false, instance: 'foo.atlassian.net' },
      monocerosHome: home,
    });
    const yml = await ymlOf('demo');
    // User override wins over catalog default (rovodev: true).
    expect(yml).toContain('rovodev: false');
    // Catalog default that wasn't overridden survives.
    expect(yml).toContain('twg: true');
    // Extra key supplied only by the user lands as-is.
    expect(yml).toContain('instance: foo.atlassian.net');
  });

  it('runAddFeature errors on an unknown short-name and lists available features', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    await expect(
      runAddFeature({
        ...baseOpts,
        name: 'demo',
        ref: 'nonexistent-feature',
        monocerosHome: home,
      }),
    ).rejects.toThrow(/Unknown feature: "nonexistent-feature"/);
  });

  it('runAddFeature redirects to add-language when given a language short-name', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    await expect(
      runAddFeature({
        ...baseOpts,
        name: 'demo',
        ref: 'node',
        monocerosHome: home,
      }),
    ).rejects.toThrow(/'node' is a language, not a feature[\s\S]*add-language/);
  });

  it('runAddFeature errors when re-adding a plain feature with different options', async () => {
    // Plain feature / raw ref keeps the overwrite-protected behavior: once
    // it's in the yml, re-adding with different options is an error.
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    await runAddFeature({
      ...baseOpts,
      name: 'demo',
      ref: 'ghcr.io/devcontainers/features/docker-in-docker:2',
      options: { version: 'latest' },
      monocerosHome: home,
    });
    await expect(
      runAddFeature({
        ...baseOpts,
        name: 'demo',
        ref: 'ghcr.io/devcontainers/features/docker-in-docker:2',
        options: { version: '20.10' },
        monocerosHome: home,
      }),
    ).rejects.toThrow(/different options/);
  });

  // OpenCode's version is `2` for a new entry and 1.x for a yml without it.
  it('runAddFeature gives a new opencode entry version 2 and leaves an old one alone', async () => {
    const add = () =>
      runAddFeature({
        ...baseOpts,
        name: 'demo',
        ref: 'opencode',
        monocerosHome: home,
      });
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    await add();
    const fresh = await ymlOf('demo');
    expect(fresh).toMatch(/version: ["']2["']/);
    // Does nothing in OpenCode 2, so a new entry does not carry it.
    expect(fresh).not.toContain('lsp');
    // Model and effort come from the env file, where `add-feature` asks for them.
    expect(fresh).toContain('model: ${OPENCODE_DEFAULT_MODEL}');
    expect(fresh).toContain('effort: ${OPENCODE_DEFAULT_MODEL_EFFORT}');
    const env = await fs.readFile(
      path.join(home, 'container-configs', 'demo.env'),
      'utf8',
    );
    expect(env).toMatch(/^OPENCODE_DEFAULT_MODEL=$/m);
    expect(env).toMatch(/^OPENCODE_DEFAULT_MODEL_EFFORT=$/m);

    // The same entry as it was written before OpenCode 2.
    const old = fresh
      .replace(/^( *)version: ["']2["']\n/m, '$1lsp: false\n')
      .replace('model: ${OPENCODE_DEFAULT_MODEL}', 'model: ""')
      .replace(/^ *effort: .*\n/m, '');
    await writeYml('demo', old);
    await add();
    expect(await ymlOf('demo')).toBe(old);

    // And one the builder keeps on 1.x: naming no version is not a wish for 2.
    const pinned = fresh.replace(/version: ["']2["']/, "version: '1'");
    await writeYml('demo', pinned);
    await expect(add()).rejects.toThrow(/different options/);
    expect(await ymlOf('demo')).toBe(pinned);
  });

  it('runAddFeature "different options" error echoes the user-typed short-name, not the ref', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    await runAddFeature({
      ...baseOpts,
      name: 'demo',
      ref: 'atlassian', // bare selector: not a preset, overwrite-protected
      monocerosHome: home,
    });
    await expect(
      runAddFeature({
        ...baseOpts,
        name: 'demo',
        ref: 'atlassian',
        options: { rovodev: false }, // different from catalog default
        monocerosHome: home,
      }),
      // The hint has to be a command that works when pasted: `remove-feature`
      // takes the container name first, and the message used to omit it.
    ).rejects.toThrow(
      /Feature atlassian is already configured[\s\S]*monoceros remove-feature demo atlassian/,
    );
  });

  it('runAddFeature adds a sub-tool preset into an existing entry without dropping siblings', async () => {
    // The reported case: atlassian already configured for twg only; adding
    // the forge sub-tool flips forge on and leaves twg/rovodev as they were
    // (booleans OR — true wins).
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    await runAddFeature({
      ...baseOpts,
      name: 'demo',
      ref: 'atlassian/twg', // rovodev:false, twg:true, forge:false
      monocerosHome: home,
    });
    const second = await runAddFeature({
      ...baseOpts,
      name: 'demo',
      ref: 'atlassian/forge', // rovodev:false, twg:false, forge:true
      monocerosHome: home,
    });
    expect(second.status).toBe('updated');
    const yml = await ymlOf('demo');
    expect(yml).toContain('twg: true'); // preserved — OR never clears it
    expect(yml).toContain('forge: true'); // the added sub-tool
    expect(yml).toContain('rovodev: false'); // still off (false OR false)
    // env placeholders from the original add survive the merge
    expect(yml).toMatch(/^\s+apiToken: \$\{ATLASSIAN_API_TOKEN\}\s*$/m);
  });

  it('runAddFeature re-adding the same sub-tool preset is a no-op', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    await runAddFeature({
      ...baseOpts,
      name: 'demo',
      ref: 'atlassian/twg',
      monocerosHome: home,
    });
    const before = await ymlOf('demo');
    const second = await runAddFeature({
      ...baseOpts,
      name: 'demo',
      ref: 'atlassian/twg',
      monocerosHome: home,
    });
    expect(second.status).toBe('no-change');
    expect(await ymlOf('demo')).toBe(before);
  });

  it('runAddFeature on a fresh init yml keeps the routing section header at column 0', async () => {
    // Regression for a user-visible bug where init-generated yml +
    // subsequent add-feature scrambled the column-0 routing/repos
    // section header comments into the features block. The fix is
    // the centralised relocateLeakedSectionComments() pass in
    // mutate() — without that, yaml-lib's parser attaches the
    // `# Container ports exposed…` block to the previous top-level
    // pair's deepest leaf, and re-emit indents it 4 spaces inside.
    await writeYml(
      'demo',
      [
        '# Solution-config — describes what should be inside your dev-container.',
        '',
        'schemaVersion: 1',
        'name: demo',
        '',
        'features:',
        '',
        '  - ref: ghcr.io/getmonoceros/monoceros-features/claude-code:1',
        '    # options:',
        '    #   apiKey:',
        '',
        '# Container ports exposed to the host through Traefik. Reach them in your',
        '# browser as demo-<port>.localhost (e.g. demo-3000.localhost). The first',
        '# entry is the default route and is also reachable as the bare',
        '# demo.localhost. Manage the list with `monoceros add-port`.',
        'routing:',
        '  ports:',
        '    - 3000',
        '',
      ].join('\n'),
    );
    await runAddFeature({
      ...baseOpts,
      name: 'demo',
      ref: 'atlassian',
      options: { apiToken: 'tok', email: 'me@example.com' },
      monocerosHome: home,
    });
    const yml = await ymlOf('demo');
    // The routing section header MUST still sit at column 0 (no
    // leading whitespace) directly above `routing:` — not indented
    // inside the features block.
    expect(yml).toMatch(/^# Container ports exposed to the host/m);
    expect(yml).toMatch(/^routing:$/m);
    // No version of that header line at deeper indent.
    expect(yml).not.toMatch(/^[ \t]+# Container ports exposed/m);
  });

  it('runAddFeature attaches the manifest-driven header block above the new entry', async () => {
    // Same per-feature header (`<Name> — <description>`, options
    // summary, documentationURL) the init generator emits, so a
    // feature added via add-feature reads the same as one added via
    // `init --with-features=…`. Builders shouldn't lose context just because
    // they came in through a different entry point.
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    await runAddFeature({
      ...baseOpts,
      name: 'demo',
      ref: 'atlassian',
      monocerosHome: home,
    });
    const yml = await ymlOf('demo');
    // Tagline + first description sentence land as commentBefore.
    expect(yml).toMatch(/^\s*# Atlassian: /m);
    // Then the feature's page, and nothing that restates it.
    expect(yml).toMatch(
      /^\s*# https:\/\/getmonoceros\.build\/docs\/features\/atlassian\/$/m,
    );
    expect(yml).not.toMatch(/^\s*# Options: /m);
    expect(yml).not.toMatch(/for further information/);
    // The header sits ABOVE the dash, not interleaved with it
    // (yaml-lib's other emission mode would produce `- # Atlassian`).
    expect(yml).not.toMatch(/-\s+# Atlassian/);
  });

  it('runRemoveFeature strips the per-feature header comment, not just the ref+options', async () => {
    // Regression for a user-visible bug: yaml-lib parses the header
    // comment block that visually precedes a sequence-item as the
    // trailing `.comment` of the PREVIOUS sequence-item (separated
    // by a `\n\n` from that previous item's own inline hints).
    // splice() removes the target entry but doesn't touch the
    // previous sibling — so the header lines used to survive in the
    // previous entry's trailing comment and re-emit as orphaned
    // column-2 prose under `features:`.
    await writeYml(
      'demo',
      [
        'schemaVersion: 1',
        'name: demo',
        '',
        'features:',
        '',
        '  - ref: ghcr.io/getmonoceros/monoceros-features/claude-code:1',
        '    # options:',
        '    #   apiKey:',
        '',
        '  # Atlassian — header that yaml-lib will park on the claude entry',
        '  # second line of that header.',
        '  # Options: …',
        '  - ref: ghcr.io/getmonoceros/monoceros-features/atlassian:1',
        '    options:',
        '      twg: true',
        '',
      ].join('\n'),
    );
    await runRemoveFeature({
      ...baseOpts,
      name: 'demo',
      ref: 'atlassian',
      monocerosHome: home,
    });
    const yml = await ymlOf('demo');
    expect(yml).not.toContain('atlassian');
    expect(yml).not.toContain('Atlassian — header');
    expect(yml).not.toMatch(/^[ \t]*# Options: …/m);
    // Claude entry + its own commented options-hint must still be there.
    expect(yml).toContain('claude-code:1');
    expect(yml).toMatch(/^\s+# options:\s*$/m);
  });

  // The two role features left the catalog for `agent-roles` (ADR 0067).
  // Their names keep working: a plugin's `init` line or a builder's habit adds
  // the replacement, and the remove command apply prints for an old yml finds
  // the old entry instead of answering "Unknown feature".
  it('runAddFeature takes a retired name and adds its replacement', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    await runAddFeature({
      ...baseOpts,
      name: 'demo',
      ref: 'claude-code-roles',
      monocerosHome: home,
    });
    const yml = await ymlOf('demo');
    expect(yml).toContain('monoceros-features/agent-roles:1');
    expect(yml).not.toContain('claude-code-roles');
  });

  // Whether someone works in an agent is not in the yml, so add-feature sets
  // no model for anyone. It writes the whole `roles:` block commented out,
  // for all three agents, with Claude Code's recommended aliases and
  // placeholders for the others.
  it('runAddFeature writes the roles of each agent as env references', async () => {
    await writeYml(
      'demo',
      [
        'schemaVersion: 1',
        'name: demo',
        'features:',
        '  - ref: ghcr.io/getmonoceros/monoceros-features/claude-code:1',
        '',
      ].join('\n'),
    );
    await runAddFeature({
      ...baseOpts,
      name: 'demo',
      ref: 'agent-roles',
      monocerosHome: home,
    });
    let yml = await ymlOf('demo');
    expect(yml).toMatch(/^ {4}roles:$/m);
    expect(yml).toContain('model: ${AGENT_ROLES_CLAUDE_PLANNER_MODEL}');
    expect(yml).toContain('effort: ${AGENT_ROLES_CLAUDE_REVIEWER_EFFORT}');
    expect(yml).not.toContain('COPILOT');
    const env = await fs.readFile(
      path.join(home, 'container-configs', 'demo.env'),
      'utf8',
    );
    expect(env).toContain('AGENT_ROLES_CLAUDE_PLANNER_MODEL=\n');
    expect(env).toContain('AGENT_ROLES_CLAUDE_DEVELOPER_EFFORT=\n');

    // An agent added later gets its own lines, and they are seeded too.
    await runAddFeature({
      ...baseOpts,
      name: 'demo',
      ref: 'copilot',
      monocerosHome: home,
    });
    yml = await ymlOf('demo');
    expect(yml).toContain('model: ${AGENT_ROLES_COPILOT_DEVELOPER_MODEL}');
    expect(yml).toContain('model: ${AGENT_ROLES_CLAUDE_PLANNER_MODEL}');
    expect(
      await fs.readFile(
        path.join(home, 'container-configs', 'demo.env'),
        'utf8',
      ),
    ).toContain('AGENT_ROLES_COPILOT_REVIEWER_EFFORT=\n');
  });

  it('runAddFeature writes no roles block without a coding agent, and says so', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    const warn = vi.spyOn(consola, 'warn').mockImplementation(() => {});
    try {
      await runAddFeature({
        ...baseOpts,
        name: 'demo',
        ref: 'agent-roles',
        monocerosHome: home,
      });
      expect(await ymlOf('demo')).not.toMatch(/^\s+roles:/m);
      const said = warn.mock.calls.map((c) => String(c[0])).join('\n');
      expect(said).toContain('has no coding agent yet');
      expect(said).toContain('monoceros add-feature demo claude');
    } finally {
      warn.mockRestore();
    }
  });

  // Apply's hint for an older yml says: add agent-roles, then remove the old
  // feature. The add has to keep what the builder had set there, or the
  // switch quietly puts every role on the session's model.
  it('runAddFeature carries the replaced features’ models into roles:', async () => {
    await writeYml(
      'demo',
      [
        'schemaVersion: 1',
        'name: demo',
        'features:',
        '  - ref: ghcr.io/getmonoceros/monoceros-features/claude-code:1',
        '  - ref: ghcr.io/getmonoceros/monoceros-features/claude-code-roles:1',
        '    options:',
        '      plannerModel: "opus"',
        '      plannerEffort: "high"',
        '      implementModel: "sonnet"',
        '      implementEffort: "medium"',
        '  - ref: ghcr.io/getmonoceros/monoceros-features/opencode-roles:1',
        '    options:',
        '      plannerModel: "openrouter/moonshotai/kimi-k3"',
        '      implementEffort: ""',
        '',
      ].join('\n'),
    );
    await runAddFeature({
      ...baseOpts,
      name: 'demo',
      ref: 'agent-roles',
      monocerosHome: home,
    });
    await runRemoveFeature({
      ...baseOpts,
      name: 'demo',
      ref: 'claude-code-roles',
      monocerosHome: home,
    });
    await runRemoveFeature({
      ...baseOpts,
      name: 'demo',
      ref: 'opencode-roles',
      monocerosHome: home,
    });
    const yml = await ymlOf('demo');
    expect(yml).toMatch(/^ {4}roles:$/m);
    expect(yml).not.toContain('claude-code-roles');
    expect(yml).not.toContain('opencode-roles');
    // The carried values stay literal, every other field is a reference.
    const opts = solutionConfigToCreateOptions(parseConfig(yml).config);
    expect(opts.agentRoles).toEqual({
      planner: {
        'claude-code': { model: 'opus', effort: 'high' },
        opencode: {
          model: 'openrouter/moonshotai/kimi-k3',
          effort: '${AGENT_ROLES_OPENCODE_PLANNER_EFFORT}',
        },
      },
      developer: {
        'claude-code': { model: 'sonnet', effort: 'medium' },
        opencode: {
          model: '${AGENT_ROLES_OPENCODE_DEVELOPER_MODEL}',
          effort: '${AGENT_ROLES_OPENCODE_DEVELOPER_EFFORT}',
        },
      },
      reviewer: {
        'claude-code': {
          model: '${AGENT_ROLES_CLAUDE_REVIEWER_MODEL}',
          effort: '${AGENT_ROLES_CLAUDE_REVIEWER_EFFORT}',
        },
        opencode: {
          model: '${AGENT_ROLES_OPENCODE_REVIEWER_MODEL}',
          effort: '${AGENT_ROLES_OPENCODE_REVIEWER_EFFORT}',
        },
      },
    });
  });

  it('runRemoveFeature removes a retired feature by its old short name', async () => {
    await writeYml(
      'demo',
      [
        'schemaVersion: 1',
        'name: demo',
        'features:',
        '  - ref: ghcr.io/getmonoceros/monoceros-features/claude-code:1',
        '  - ref: ghcr.io/getmonoceros/monoceros-features/opencode-roles:1',
        '',
      ].join('\n'),
    );
    await runRemoveFeature({
      ...baseOpts,
      name: 'demo',
      ref: 'opencode-roles',
      monocerosHome: home,
    });
    const yml = await ymlOf('demo');
    expect(yml).not.toContain('opencode-roles');
    expect(yml).toContain('claude-code:1');
  });

  it('runRemoveFeature accepts a short-name (atlassian)', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    await runAddFeature({
      ...baseOpts,
      name: 'demo',
      ref: 'atlassian',
      monocerosHome: home,
    });
    await runRemoveFeature({
      ...baseOpts,
      name: 'demo',
      ref: 'atlassian',
      monocerosHome: home,
    });
    const yml = await ymlOf('demo');
    // The feature block went away — only schemaVersion / name remain.
    expect(yml).not.toContain(
      'ghcr.io/getmonoceros/monoceros-features/atlassian:1',
    );
  });

  it('runAddRepo appends a repo entry, omitting redundant path', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    await runAddRepo({
      ...baseOpts,
      name: 'demo',
      url: 'https://github.com/foo/bar.git',
      monocerosHome: home,
    });
    const yml = await ymlOf('demo');
    expect(yml).toContain('repos:');
    expect(yml).toContain('- url: https://github.com/foo/bar.git');
    // path matches the URL-derived default ("bar") so it's omitted as
    // an active key — but appears as a single-`#` commented hint under
    // the entry so the builder can set it later without re-reading the
    // docs. Same shape `init --with-repo=…` emits.
    expect(yml).not.toMatch(/^ {4}path:/m);
    expect(yml).toMatch(/^ {4}# path:\s*$/m);
  });

  it('runAddRepo adds the provider CLI feature to the yml (github → github-cli)', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    await runAddRepo({
      ...baseOpts,
      name: 'demo',
      url: 'https://github.com/foo/bar.git',
      monocerosHome: home,
    });
    const yml = await ymlOf('demo');
    expect(yml).toContain('features:');
    expect(yml).toContain('github-cli');
  });

  it('runAddRepo adds gitlab-cli for a gitlab repo', async () => {
    await writeYml('gl', 'schemaVersion: 1\nname: gl\n');
    await runAddRepo({
      ...baseOpts,
      name: 'gl',
      url: 'https://gitlab.com/foo/bar.git',
      monocerosHome: home,
    });
    expect(await ymlOf('gl')).toContain('gitlab-cli');
  });

  it('runAddRepo adds the atlassian twg preset for a bitbucket repo (ADR 0035)', async () => {
    await writeYml('bb', 'schemaVersion: 1\nname: bb\n');
    await runAddRepo({
      ...baseOpts,
      name: 'bb',
      url: 'https://bitbucket.org/acme/app.git',
      monocerosHome: home,
    });
    const yml = await ymlOf('bb');
    // Bitbucket's CLI in Monoceros is twg, so a bitbucket repo pulls in the
    // atlassian feature's `twg` preset - twg only, no Rovo Dev or Forge.
    expect(yml).toContain(
      '- ref: ghcr.io/getmonoceros/monoceros-features/atlassian:1',
    );
    expect(yml).toContain('rovodev: false');
    expect(yml).toContain('twg: true');
    expect(yml).toContain('forge: false');
  });

  it('runAddRepo scaffolds a container git.user placeholder + seeds .env for the first repo', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    await runAddRepo({
      ...baseOpts,
      name: 'demo',
      url: 'https://github.com/foo/bar.git',
      monocerosHome: home,
    });
    const yml = await ymlOf('demo');
    expect(yml).toMatch(/^git:/m);
    expect(yml).toContain('name: ${GIT_USER_NAME}');
    expect(yml).toContain('email: ${GIT_USER_EMAIL}');
    const env = await fs.readFile(
      path.join(home, 'container-configs', 'demo.env'),
      'utf8',
    );
    expect(env).toMatch(/^GIT_USER_NAME=$/m);
    expect(env).toMatch(/^GIT_USER_EMAIL=$/m);
  });

  it('runAddRepo leaves an existing git.user untouched', async () => {
    await writeYml(
      'demo',
      [
        'schemaVersion: 1',
        'name: demo',
        'git:',
        '  user:',
        '    name: Existing Name',
        '    email: existing@example.com',
        '',
      ].join('\n'),
    );
    await runAddRepo({
      ...baseOpts,
      name: 'demo',
      url: 'https://github.com/foo/bar.git',
      monocerosHome: home,
    });
    const yml = await ymlOf('demo');
    expect(yml).toContain('name: Existing Name');
    expect(yml).not.toContain('${GIT_USER_NAME}');
  });

  it('runAddRepo rejects a malformed literal --git-email at the flag entry', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    await expect(
      runAddRepo({
        ...baseOpts,
        name: 'demo',
        url: 'https://github.com/foo/bar.git',
        gitName: 'Me',
        gitEmail: 'not-an-email',
        monocerosHome: home,
      }),
    ).rejects.toThrow(/Invalid --git-email/);
  });

  it('runAddRepo accepts a ${VAR} placeholder for --git-email', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    const result = await runAddRepo({
      ...baseOpts,
      name: 'demo',
      url: 'https://github.com/foo/bar.git',
      gitName: '${GIT_USER_NAME}',
      gitEmail: '${GIT_USER_EMAIL}',
      monocerosHome: home,
    });
    expect(result.status).toBe('updated');
    const yml = await ymlOf('demo');
    expect(yml).toContain('email: ${GIT_USER_EMAIL}');
  });

  it('runAddRepo persists a non-default path via path option', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    await runAddRepo({
      ...baseOpts,
      name: 'demo',
      url: 'https://github.com/foo/bar.git',
      path: 'apps/ui',
      monocerosHome: home,
    });
    const yml = await ymlOf('demo');
    expect(yml).toContain('path: apps/ui');
  });

  it('runAddRepo is idempotent on same url + same effective path', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    await runAddRepo({
      ...baseOpts,
      name: 'demo',
      url: 'https://github.com/foo/bar.git',
      monocerosHome: home,
    });
    const result = await runAddRepo({
      ...baseOpts,
      name: 'demo',
      url: 'https://github.com/foo/bar.git',
      monocerosHome: home,
    });
    expect(result.status).toBe('no-change');
  });

  it('runAddRepo persists per-repo gitUser when both name + email given', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    await runAddRepo({
      ...baseOpts,
      name: 'demo',
      url: 'https://github.com/work/api.git',
      gitName: 'Thorsten (work)',
      gitEmail: 'tk@conciso.de',
      monocerosHome: home,
    });
    const yml = await ymlOf('demo');
    expect(yml).toContain('git:');
    expect(yml).toContain('user:');
    expect(yml).toContain('name: Thorsten (work)');
    expect(yml).toContain('email: tk@conciso.de');
  });

  it('runAddRepo errors when only one of --git-name / --git-email is given', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    await expect(
      runAddRepo({
        ...baseOpts,
        name: 'demo',
        url: 'https://github.com/work/api.git',
        gitName: 'me',
        monocerosHome: home,
      }),
    ).rejects.toThrow(/git-name and --git-email must be set together/);
  });

  it('runAddRepo updates per-repo gitUser in-place when called again with different values', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    await runAddRepo({
      ...baseOpts,
      name: 'demo',
      url: 'https://github.com/work/api.git',
      gitName: 'old',
      gitEmail: 'old@example.com',
      monocerosHome: home,
    });
    const result = await runAddRepo({
      ...baseOpts,
      name: 'demo',
      url: 'https://github.com/work/api.git',
      gitName: 'new',
      gitEmail: 'new@example.com',
      monocerosHome: home,
    });
    expect(result.status).toBe('updated');
    const yml = await ymlOf('demo');
    expect(yml).toContain('name: new');
    expect(yml).toContain('email: new@example.com');
    expect(yml).not.toContain('old@example.com');
    // Still just one repo entry — no duplicate appended.
    expect(
      yml.match(/- url: https:\/\/github\.com\/work\/api\.git/g),
    ).toHaveLength(1);
  });

  it('runAddRepo adds a second entry when same url has different path', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    await runAddRepo({
      ...baseOpts,
      name: 'demo',
      url: 'https://github.com/foo/bar.git',
      monocerosHome: home,
    });
    await runAddRepo({
      ...baseOpts,
      name: 'demo',
      url: 'https://github.com/foo/bar.git',
      path: 'apps/bar-feature',
      monocerosHome: home,
    });
    const yml = await ymlOf('demo');
    // Two entries: the first omits path (URL-derived), the second
    // sets the explicit subfolder path.
    expect(
      yml.match(/- url: https:\/\/github\.com\/foo\/bar\.git/g),
    ).toHaveLength(2);
    expect(yml).toContain('path: apps/bar-feature');
  });

  it('runAddRepo rejects provider=gitea (Gitea is not a supported provider)', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    await expect(
      runAddRepo({
        ...baseOpts,
        name: 'demo',
        url: 'https://gitea.deine-firma.de/team/app.git',
        provider: 'gitea',
        monocerosHome: home,
      }),
    ).rejects.toThrow(/provider/i);
  });

  it('runAddRepo persists provider field for self-hosted GitLab', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    await runAddRepo({
      ...baseOpts,
      name: 'demo',
      url: 'https://git.firma.de/team/app.git',
      provider: 'gitlab',
      monocerosHome: home,
    });
    const yml = await ymlOf('demo');
    expect(yml).toContain('- url: https://git.firma.de/team/app.git');
    expect(yml).toContain('provider: gitlab');
  });

  it('runAddRepo errors when non-canonical host has no --provider', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    await expect(
      runAddRepo({
        ...baseOpts,
        name: 'demo',
        url: 'https://git.firma.de/team/app.git',
        monocerosHome: home,
      }),
    ).rejects.toThrow(/--provider=github\|gitlab\|bitbucket/);
  });

  it('runAddRepo accepts --provider matching the canonical host (no-op write)', async () => {
    // Passing --provider=github for github.com is harmless — we just
    // don't persist the field (auto-detection would do the same).
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    await runAddRepo({
      ...baseOpts,
      name: 'demo',
      url: 'https://github.com/foo/bar.git',
      provider: 'github',
      monocerosHome: home,
    });
    const yml = await ymlOf('demo');
    expect(yml).toContain('- url: https://github.com/foo/bar.git');
    // No ACTIVE `provider:` key — github.com auto-detects.
    expect(yml).not.toMatch(/^ {4}provider:/m);
    // But the commented hint still shows so the builder can override.
    expect(yml).toMatch(/^ {4}# provider:\s*$/m);
  });

  it('runAddRepo rejects --provider that contradicts the canonical host', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    await expect(
      runAddRepo({
        ...baseOpts,
        name: 'demo',
        url: 'https://github.com/foo/bar.git',
        provider: 'gitlab',
        monocerosHome: home,
      }),
    ).rejects.toThrow(/contradicts host/);
  });

  it('runAddRepo rejects an invalid --provider value', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    await expect(
      runAddRepo({
        ...baseOpts,
        name: 'demo',
        url: 'https://git.firma.de/team/app.git',
        provider: 'sourcehut',
        monocerosHome: home,
      }),
    ).rejects.toThrow(/Invalid --provider/);
  });

  it('runAddRepo updates provider in-place when called again with different value', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    await runAddRepo({
      ...baseOpts,
      name: 'demo',
      url: 'https://git.firma.de/team/app.git',
      provider: 'gitlab',
      monocerosHome: home,
    });
    const result = await runAddRepo({
      ...baseOpts,
      name: 'demo',
      url: 'https://git.firma.de/team/app.git',
      provider: 'bitbucket',
      monocerosHome: home,
    });
    expect(result.status).toBe('updated');
    const yml = await ymlOf('demo');
    expect(yml).toContain('provider: bitbucket');
    expect(yml).not.toContain('provider: gitlab');
  });

  it('runAddRepo on-the-fly: skips clone when the container is not running', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    let execCalls = 0;
    await runAddRepo({
      ...baseOpts,
      name: 'demo',
      url: 'https://github.com/foo/bar.git',
      monocerosHome: home,
      // No running container — lookup returns empty stdout, exit 0.
      containerLookupDocker: async () => ({
        stdout: '',
        stderr: '',
        exitCode: 0,
      }),
      containerExec: async () => {
        execCalls++;
        return { exitCode: 0 };
      },
    });
    expect(execCalls).toBe(0);
  });

  it('runAddRepo on-the-fly: clones inside the container when one is running', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    // A configured token for the provider (ADR 0031) — the on-the-fly
    // clone authenticates with it, no host git tooling.
    await writeFile(
      path.join(home, 'container-configs', 'demo.env'),
      'GITHUB_API_TOKEN=tok\n',
    );
    let execCommand: string | undefined;
    await runAddRepo({
      ...baseOpts,
      name: 'demo',
      url: 'https://github.com/foo/bar.git',
      monocerosHome: home,
      containerLookupDocker: async () => ({
        stdout: 'deadbeef0001\n',
        stderr: '',
        exitCode: 0,
      }),
      containerExec: async (containerId, argv) => {
        // Capture the bash -c script body so we can assert what the
        // clone command looks like (paths, quoting, idempotency
        // guard).
        if (argv[0] === 'bash' && argv[1] === '-c') {
          execCommand = argv[2];
        }
        expect(containerId).toBe('deadbeef0001');
        return { exitCode: 0 };
      },
    });
    expect(execCommand).toBeDefined();
    // The clone is wrapped with an inline `git -c credential.helper=…`
    // so it works regardless of what post-create.sh has set globally
    // (post-create runs once at container-up; a container that
    // started life without HTTPS repos wouldn't have the helper set).
    expect(execCommand!).toMatch(
      /git -c 'credential\.helper=store --file=\/workspaces\/demo\/\.monoceros\/git-credentials' clone 'https:\/\/github\.com\/foo\/bar\.git' 'projects\/bar'/,
    );
    expect(execCommand!).toContain(`cd /workspaces/demo`);
    expect(execCommand!).toContain(`[ -d 'projects/bar' ]`);
  });

  it('runAddRepo on-the-fly: applies per-repo git.user via `git config` after clone', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    await writeFile(
      path.join(home, 'container-configs', 'demo.env'),
      'GITHUB_API_TOKEN=tok\n',
    );
    let execCommand: string | undefined;
    await runAddRepo({
      ...baseOpts,
      name: 'demo',
      url: 'https://github.com/foo/bar.git',
      gitName: 'Alice Example',
      gitEmail: 'alice@example.com',
      monocerosHome: home,
      containerLookupDocker: async () => ({
        stdout: 'deadbeef0002\n',
        stderr: '',
        exitCode: 0,
      }),
      containerExec: async (_id, argv) => {
        if (argv[0] === 'bash' && argv[1] === '-c') execCommand = argv[2];
        return { exitCode: 0 };
      },
    });
    expect(execCommand!).toContain(
      `git -C 'projects/bar' config user.name 'Alice Example'`,
    );
    expect(execCommand!).toContain(
      `git -C 'projects/bar' config user.email 'alice@example.com'`,
    );
  });

  it('runAddRepo on-the-fly: with no token, still clones (public) but warns', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    // No <name>.env and no global token: a missing token is non-fatal
    // (public repos clone read-only). The clone still runs; a warning
    // says it'll fail if the repo is private.
    let execCommand: string | undefined;
    const warns: string[] = [];
    await runAddRepo({
      ...baseOpts,
      name: 'demo',
      url: 'https://github.com/foo/bar.git',
      monocerosHome: home,
      logger: {
        info: () => {},
        success: () => {},
        warn: (m) => warns.push(m),
      },
      containerLookupDocker: async () => ({
        stdout: 'deadbeef0003\n',
        stderr: '',
        exitCode: 0,
      }),
      containerExec: async (_id, argv) => {
        if (argv[0] === 'bash' && argv[1] === '-c') execCommand = argv[2];
        return { exitCode: 0 };
      },
    });
    const yml = await ymlOf('demo');
    expect(yml).toContain('- url: https://github.com/foo/bar.git');
    // Clone ran despite no token…
    expect(execCommand).toContain("clone 'https://github.com/foo/bar.git'");
    // …but the builder was warned.
    expect(warns.some((m) => /token/i.test(m))).toBe(true);
  });

  it('runAddRepo on-the-fly: private clone fails with no token → prominent block', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    const errWrite = vi
      .spyOn(process.stderr, 'write')
      .mockImplementation(() => true);
    try {
      await runAddRepo({
        ...baseOpts,
        name: 'demo',
        url: 'https://github.com/foo/bar.git',
        monocerosHome: home,
        containerLookupDocker: async () => ({
          stdout: 'deadbeef0004\n',
          stderr: '',
          exitCode: 0,
        }),
        // No token + clone fails (private repo) → apply-level warning block.
        containerExec: async () => ({ exitCode: 128 }),
      });
      const out = errWrite.mock.calls.map((c) => String(c[0])).join('');
      expect(out).toContain('UNAUTHENTICATED');
      expect(out).toContain('GITHUB_API_TOKEN');
    } finally {
      errWrite.mockRestore();
    }
  });

  it('errors when the named config does not exist', async () => {
    await expect(
      runAddLanguage({
        ...baseOpts,
        name: 'nope',
        language: 'python',
        monocerosHome: home,
      }),
    ).rejects.toThrow(/No such config.*nope\.yml/);
  });

  it('rejects an invalid container name without touching disk', async () => {
    await expect(
      runAddLanguage({
        ...baseOpts,
        name: 'has space',
        language: 'python',
        monocerosHome: home,
      }),
    ).rejects.toThrow(/Invalid container name/);
  });

  // ─── remove-* ─────────────────────────────────────────────────────

  it('runRemoveLanguage removes the entry and drops the empty array', async () => {
    await writeYml(
      'demo',
      [
        '# my notes',
        'schemaVersion: 1',
        'name: demo',
        'languages:',
        '  - python',
        '',
      ].join('\n'),
    );
    const result = await runRemoveLanguage({
      ...baseOpts,
      name: 'demo',
      language: 'python',
      monocerosHome: home,
    });
    expect(result.status).toBe('updated');
    const yml = await ymlOf('demo');
    expect(yml).toContain('# my notes');
    expect(yml).not.toContain('python');
    expect(yml).not.toContain('languages:');
  });

  it('runRemoveService removes one service while leaving others intact', async () => {
    await writeYml(
      'demo',
      [
        'schemaVersion: 1',
        'name: demo',
        'services:',
        '  - name: postgres',
        '    image: postgres:18',
        '  - name: redis',
        '    image: redis:8',
        '',
      ].join('\n'),
    );
    await runRemoveService({
      ...baseOpts,
      name: 'demo',
      service: 'postgres',
      monocerosHome: home,
    });
    const yml = await ymlOf('demo');
    expect(yml).toContain('name: redis');
    expect(yml).not.toContain('postgres');
  });

  it('runRemoveLanguage is a no-op when the entry is missing', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    const result = await runRemoveLanguage({
      ...baseOpts,
      name: 'demo',
      language: 'python',
      monocerosHome: home,
    });
    expect(result.status).toBe('no-change');
  });

  it('runRemoveAptPackages strips multiple, preserving comments on survivors', async () => {
    await writeYml(
      'demo',
      [
        'schemaVersion: 1',
        'name: demo',
        'aptPackages:',
        '  - make',
        '  - jq # JSON in shell',
        '  - curl',
        '',
      ].join('\n'),
    );
    await runRemoveAptPackages({
      ...baseOpts,
      name: 'demo',
      packages: ['make', 'curl'],
      monocerosHome: home,
    });
    const yml = await ymlOf('demo');
    expect(yml).toContain('- jq # JSON in shell');
    expect(yml).not.toContain('- make');
    expect(yml).not.toContain('- curl');
  });

  it('runRemoveFeature drops a feature entry by ref', async () => {
    await writeYml(
      'demo',
      [
        'schemaVersion: 1',
        'name: demo',
        'features:',
        '  - ref: ghcr.io/devcontainers/features/docker-in-docker:2',
        '    options:',
        '      version: latest',
        '',
      ].join('\n'),
    );
    await runRemoveFeature({
      ...baseOpts,
      name: 'demo',
      ref: 'ghcr.io/devcontainers/features/docker-in-docker:2',
      monocerosHome: home,
    });
    const yml = await ymlOf('demo');
    expect(yml).not.toContain('docker-in-docker');
    expect(yml).not.toContain('features:');
  });

  it('runRemoveFromUrl drops an install URL', async () => {
    await writeYml(
      'demo',
      [
        'schemaVersion: 1',
        'name: demo',
        'installUrls:',
        '  - https://example.com/a',
        '  - https://example.com/b',
        '',
      ].join('\n'),
    );
    await runRemoveFromUrl({
      ...baseOpts,
      name: 'demo',
      url: 'https://example.com/a',
      monocerosHome: home,
    });
    const yml = await ymlOf('demo');
    expect(yml).toContain('- https://example.com/b');
    expect(yml).not.toContain('- https://example.com/a');
  });

  it('runRemoveRepo matches by url', async () => {
    await writeYml(
      'demo',
      [
        'schemaVersion: 1',
        'name: demo',
        'repos:',
        '  - url: https://github.com/foo/bar.git',
        '  - url: https://github.com/foo/baz.git',
        '',
      ].join('\n'),
    );
    await runRemoveRepo({
      ...baseOpts,
      name: 'demo',
      target: 'https://github.com/foo/bar.git',
      monocerosHome: home,
    });
    const yml = await ymlOf('demo');
    expect(yml).toContain('baz.git');
    expect(yml).not.toContain('bar.git');
  });

  it('runRemoveRepo matches by derived (URL-default) name', async () => {
    await writeYml(
      'demo',
      [
        'schemaVersion: 1',
        'name: demo',
        'repos:',
        '  - url: https://github.com/foo/bar.git',
        '',
      ].join('\n'),
    );
    await runRemoveRepo({
      ...baseOpts,
      name: 'demo',
      target: 'bar',
      monocerosHome: home,
    });
    const yml = await ymlOf('demo');
    expect(yml).not.toContain('repos:');
  });

  it('runRemoveRepo matches by explicit name', async () => {
    await writeYml(
      'demo',
      [
        'schemaVersion: 1',
        'name: demo',
        'repos:',
        '  - url: https://github.com/foo/bar.git',
        '    path: ui',
        '',
      ].join('\n'),
    );
    await runRemoveRepo({
      ...portOpts,
      name: 'demo',
      target: 'ui',
      monocerosHome: home,
    });
    const yml = await ymlOf('demo');
    expect(yml).not.toContain('repos:');
  });

  // ─── ports ──────────────────────────────────────────────────────

  it('runAddPort appends ports in short form and validates round-trip', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    const result = await runAddPort({
      ...portOpts,
      name: 'demo',
      ports: [3000, 5173, 6006],
      monocerosHome: home,
    });
    expect(result.status).toBe('updated');
    const yml = await ymlOf('demo');
    expect(yml).toContain('routing:');
    expect(yml).toMatch(/routing:\s*\n\s+ports:/);
    expect(yml).toContain('- 3000');
    expect(yml).toContain('- 5173');
    expect(yml).toContain('- 6006');
    // Hot-reload side effect: Traefik dynamic config file is now there
    const dyn = await fs.readFile(
      path.join(home, 'traefik', 'dynamic', 'demo.yml'),
      'utf8',
    );
    expect(dyn).toContain('http://demo:3000');
    expect(dyn).toContain('http://demo:5173');
    expect(dyn).toContain('http://demo:6006');
  });

  // #74: the route above is worthless if the container is not on the
  // monoceros-proxy network — Traefik cannot resolve `demo` and every
  // request answers 502. Network membership is a creation-time docker
  // arg, and a container applied without ports never got it, so
  // add-port has to join it live or its "no apply needed" promise is
  // false for the first port.
  const NETWORKS_FORMAT = '{{json .NetworkSettings.Networks}}';

  /** Records every docker call; answers the two the attach path needs. */
  function recordingProxyDocker(networksJson: string) {
    const calls: string[][] = [];
    const exec = async (args: string[]) => {
      calls.push(args);
      if (args.includes(NETWORKS_FORMAT)) {
        return { stdout: networksJson, stderr: '', exitCode: 0 };
      }
      return { stdout: 'true\n', stderr: '', exitCode: 0 };
    };
    return { exec, calls };
  }

  const lookupFinding = (id: string) => async () => ({
    stdout: `${id}\n`,
    stderr: '',
    exitCode: 0,
  });

  it('runAddPort joins a running bridge-only container to the proxy network', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    const docker = recordingProxyDocker('{"bridge":{"Aliases":[]}}');
    await runAddPort({
      ...baseOpts,
      proxyDocker: docker.exec,
      containerLookupDocker: lookupFinding('c0ffee123456'),
      name: 'demo',
      ports: [3000],
      monocerosHome: home,
    });
    expect(docker.calls).toContainEqual([
      'network',
      'connect',
      '--alias',
      'demo',
      'monoceros-proxy',
      'c0ffee123456',
    ]);
  });

  it('runAddPort reconciles the network even when the port is already declared', async () => {
    // The state `check` points at: yml already lists the port, so the
    // mutation is a no-change — but the container still is not on the
    // network. Re-running add-port has to fix it, otherwise the advice
    // "run add-port again" is worthless.
    await writeYml(
      'demo',
      'schemaVersion: 1\nname: demo\nrouting:\n  ports:\n    - 3000\n',
    );
    const docker = recordingProxyDocker('{"bridge":{}}');
    const result = await runAddPort({
      ...baseOpts,
      proxyDocker: docker.exec,
      containerLookupDocker: lookupFinding('c0ffee123456'),
      name: 'demo',
      ports: [3000],
      monocerosHome: home,
    });
    expect(result.status).toBe('no-change');
    expect(docker.calls).toContainEqual([
      'network',
      'connect',
      '--alias',
      'demo',
      'monoceros-proxy',
      'c0ffee123456',
    ]);
  });

  it('runAddPort does not re-connect a container that already carries the network', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    const docker = recordingProxyDocker(
      '{"monoceros-proxy":{"Aliases":["demo"]}}',
    );
    await runAddPort({
      ...baseOpts,
      proxyDocker: docker.exec,
      containerLookupDocker: lookupFinding('c0ffee123456'),
      name: 'demo',
      ports: [3000],
      monocerosHome: home,
    });
    expect(
      docker.calls.some((c) => c[0] === 'network' && c[1] === 'connect'),
    ).toBe(false);
  });

  it('runAddPort writes the route and stays quiet when no container is running', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    const docker = recordingProxyDocker('{"bridge":{}}');
    const result = await runAddPort({
      ...portOpts, // containerLookupDocker reports nothing running
      proxyDocker: docker.exec,
      name: 'demo',
      ports: [3000],
      monocerosHome: home,
    });
    expect(result.status).toBe('updated');
    expect(
      docker.calls.some((c) => c[0] === 'network' && c[1] === 'connect'),
    ).toBe(false);
    const dyn = await fs.readFile(
      path.join(home, 'traefik', 'dynamic', 'demo.yml'),
      'utf8',
    );
    expect(dyn).toContain('http://demo:3000');
  });

  it('runAddPort / runRemovePort skip the "apply to rebuild" reminder (ports are live), other mutators keep it', async () => {
    await writeYml('live', 'schemaVersion: 1\nname: live\n');
    const infos: string[] = [];
    const capturing = {
      info: (m: string) => infos.push(m),
      success: () => {},
      warn: () => {},
    };

    const added = await runAddPort({
      ...portOpts,
      logger: capturing,
      name: 'live',
      ports: [3000],
      monocerosHome: home,
    });
    expect(added.status).toBe('updated');
    expect(infos.some((m) => m.includes('to rebuild'))).toBe(false);

    infos.length = 0;
    const removed = await runRemovePort({
      ...portOpts,
      logger: capturing,
      name: 'live',
      ports: [3000],
      monocerosHome: home,
    });
    expect(removed.status).toBe('updated');
    expect(infos.some((m) => m.includes('to rebuild'))).toBe(false);

    // A non-port (apply-only) mutator still emits the rebuild reminder.
    infos.length = 0;
    const lang = await runAddLanguage({
      ...baseOpts,
      logger: capturing,
      name: 'live',
      language: 'python',
      monocerosHome: home,
    });
    expect(lang.status).toBe('updated');
    expect(infos.some((m) => m.includes('to rebuild'))).toBe(true);
  });

  it('runAddPort refreshes the briefing (AGENTS.md) for a materialized container', async () => {
    await writeYml('webapp', 'schemaVersion: 1\nname: webapp\n');
    // Materialize the container dir so the live hot-reload path also rewrites
    // the briefing (it skips when the container was never applied).
    await mkdir(path.join(home, 'container', 'webapp'), { recursive: true });

    const result = await runAddPort({
      ...portOpts,
      name: 'webapp',
      ports: [5173],
      monocerosHome: home,
    });
    expect(result.status).toBe('updated');

    const agents = await fs.readFile(
      path.join(home, 'container', 'webapp', 'AGENTS.md'),
      'utf8',
    );
    expect(agents).toContain('5173');
  });

  it('runAddPort does not write a briefing when the container is not materialized', async () => {
    await writeYml('nomat', 'schemaVersion: 1\nname: nomat\n');
    const result = await runAddPort({
      ...portOpts,
      name: 'nomat',
      ports: [5173],
      monocerosHome: home,
    });
    expect(result.status).toBe('updated');
    // No container/<name>/ dir existed, so nothing was created there.
    expect(existsSync(path.join(home, 'container', 'nomat'))).toBe(false);
  });

  it('runAddPort is a no-op when every port is already present', async () => {
    await writeYml(
      'demo',
      [
        'schemaVersion: 1',
        'name: demo',
        'routing:',
        '  ports:',
        '    - 3000',
        '',
      ].join('\n'),
    );
    const result = await runAddPort({
      ...portOpts,
      name: 'demo',
      ports: [3000],
      monocerosHome: home,
    });
    expect(result.status).toBe('no-change');
  });

  it('runAddPort only appends the missing ports — comments survive', async () => {
    await writeYml(
      'demo',
      [
        'schemaVersion: 1',
        'name: demo',
        'routing:',
        '  ports:',
        '    - 3000 # vite',
        '    - 5173 # api',
        '',
      ].join('\n'),
    );
    const result = await runAddPort({
      ...portOpts,
      name: 'demo',
      ports: [3000, 6006],
      monocerosHome: home,
    });
    expect(result.status).toBe('updated');
    const yml = await ymlOf('demo');
    expect(yml).toContain('# vite');
    expect(yml).toContain('# api');
    expect(yml.match(/- 3000\b/g)).toHaveLength(1);
    expect(yml).toContain('- 6006');
  });

  it('runAddPort matches the long form when checking for duplicates', async () => {
    await writeYml(
      'demo',
      [
        'schemaVersion: 1',
        'name: demo',
        'routing:',
        '  ports:',
        '    - port: 9229',
        '',
      ].join('\n'),
    );
    const result = await runAddPort({
      ...portOpts,
      name: 'demo',
      ports: [9229],
      monocerosHome: home,
    });
    expect(result.status).toBe('no-change');
  });

  it('runAddPort rejects out-of-range values verbatim', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    await expect(
      runAddPort({
        ...portOpts,
        name: 'demo',
        ports: [70000],
        monocerosHome: home,
      }),
    ).rejects.toThrow(/Invalid port: 70000/);
    await expect(
      runAddPort({
        ...portOpts,
        name: 'demo',
        ports: [0],
        monocerosHome: home,
      }),
    ).rejects.toThrow(/Invalid port: 0/);
  });

  it('runAddPort --default moves an existing port to position 0', async () => {
    await writeYml(
      'demo',
      [
        'schemaVersion: 1',
        'name: demo',
        'routing:',
        '  ports:',
        '    - 3000',
        '    - 5173',
        '    - 6006',
        '',
      ].join('\n'),
    );
    const result = await runAddPort({
      ...portOpts,
      name: 'demo',
      ports: [5173],
      asDefault: true,
      monocerosHome: home,
    });
    expect(result.status).toBe('updated');
    const yml = await ymlOf('demo');
    // 5173 now first, then 3000, then 6006 — original order preserved
    // among the non-promoted entries.
    const portLines = yml
      .split('\n')
      .filter((l) => /^\s+- \d+/.test(l))
      .map((l) => l.trim());
    expect(portLines).toEqual(['- 5173', '- 3000', '- 6006']);
  });

  it('runAddPort --default inserts the port at position 0 when not present', async () => {
    await writeYml(
      'demo',
      [
        'schemaVersion: 1',
        'name: demo',
        'routing:',
        '  ports:',
        '    - 3000',
        '',
      ].join('\n'),
    );
    await runAddPort({
      ...portOpts,
      name: 'demo',
      ports: [9229],
      asDefault: true,
      monocerosHome: home,
    });
    const yml = await ymlOf('demo');
    const portLines = yml
      .split('\n')
      .filter((l) => /^\s+- \d+/.test(l))
      .map((l) => l.trim());
    expect(portLines).toEqual(['- 9229', '- 3000']);
  });

  it('runAddPort --default is a no-op when the port is already at position 0', async () => {
    await writeYml(
      'demo',
      [
        'schemaVersion: 1',
        'name: demo',
        'routing:',
        '  ports:',
        '    - 3000',
        '    - 5173',
        '',
      ].join('\n'),
    );
    const result = await runAddPort({
      ...portOpts,
      name: 'demo',
      ports: [3000],
      asDefault: true,
      monocerosHome: home,
    });
    expect(result.status).toBe('no-change');
  });

  it('runAddPort --default rejects more than one port', async () => {
    await writeYml('demo', 'schemaVersion: 1\nname: demo\n');
    await expect(
      runAddPort({
        ...portOpts,
        name: 'demo',
        ports: [3000, 5173],
        asDefault: true,
        monocerosHome: home,
      }),
    ).rejects.toThrow(/--default takes exactly one port/);
  });

  it('runRemovePort drops a port, prunes the empty routing block, and removes the dynamic config', async () => {
    await writeYml(
      'demo',
      [
        'schemaVersion: 1',
        'name: demo',
        'routing:',
        '  ports:',
        '    - 3000',
        '',
      ].join('\n'),
    );
    // Seed a stale dynamic-config file so we can prove removal sweeps it.
    await mkdir(path.join(home, 'traefik', 'dynamic'), { recursive: true });
    await writeFile(
      path.join(home, 'traefik', 'dynamic', 'demo.yml'),
      'stale\n',
    );
    await runRemovePort({
      ...portOpts,
      name: 'demo',
      ports: [3000],
      monocerosHome: home,
    });
    const yml = await ymlOf('demo');
    // The whole routing block is gone — no vscodeAutoForward set, so
    // an empty `routing:` is meaningless and gets pruned.
    expect(yml).not.toContain('routing:');
    expect(yml).not.toContain('3000');
    expect(existsSync(path.join(home, 'traefik', 'dynamic', 'demo.yml'))).toBe(
      false,
    );
  });

  it('runRemovePort matches the long form too', async () => {
    await writeYml(
      'demo',
      [
        'schemaVersion: 1',
        'name: demo',
        'routing:',
        '  ports:',
        '    - 3000',
        '    - port: 9229',
        '',
      ].join('\n'),
    );
    await runRemovePort({
      ...portOpts,
      name: 'demo',
      ports: [9229],
      monocerosHome: home,
    });
    const yml = await ymlOf('demo');
    expect(yml).toContain('- 3000');
    expect(yml).not.toMatch(/9229/);
  });

  it('runRemovePort is a no-op when the port is not present', async () => {
    await writeYml(
      'demo',
      [
        'schemaVersion: 1',
        'name: demo',
        'routing:',
        '  ports:',
        '    - 3000',
        '',
      ].join('\n'),
    );
    const result = await runRemovePort({
      ...portOpts,
      name: 'demo',
      ports: [9999],
      monocerosHome: home,
    });
    expect(result.status).toBe('no-change');
  });
});

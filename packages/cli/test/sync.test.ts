import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runSync, SyncAbortedError } from '../src/sync/index.js';
import { readConfig } from '../src/config/io.js';
import { readEnvFile } from '../src/config/env-file.js';

const CLAUDE = 'ghcr.io/getmonoceros/monoceros-features/claude-code:1';
const GH = 'ghcr.io/devcontainers/features/github-cli:1';

const TARGET = `schemaVersion: 1
name: acme
runtimeVersion: 1.5.0
features:
  - ref: ${CLAUDE}
    options:
      permissionMode: confirm
  - ref: ghcr.io/x/local-only:1
services:
  - name: postgres
    image: postgres:16
    env:
      POSTGRES_DB: mine
      POSTGRES_USER: me
`;

const TEMPLATE = `schemaVersion: 1
name: __MONOCEROS_NAME__
runtimeVersion: __MONOCEROS_RUNTIME_VERSION__
features:
  - ref: ${CLAUDE}
    options:
      permissionMode: auto
  - ref: ${GH}
services:
  - name: postgres
    image: postgres:16
    env:
      POSTGRES_DB: pod
      POSTGRES_PASSWORD: \${POSTGRES_PASSWORD}
aptPackages:
  - ripgrep
`;

let home: string;

beforeEach(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), 'mono-sync-'));
  await fs.mkdir(path.join(home, 'container-configs'), { recursive: true });
  await fs.mkdir(path.join(home, 'templates', 'workbenches'), {
    recursive: true,
  });
  await fs.writeFile(
    path.join(home, 'container-configs', 'acme.yml'),
    TARGET,
    'utf8',
  );
  await fs.writeFile(
    path.join(home, 'templates', 'workbenches', 'pod.yml'),
    TEMPLATE,
    'utf8',
  );
});

afterEach(async () => {
  await fs.rm(home, { recursive: true, force: true });
});

const silent = { info: () => {}, success: () => {}, warn: () => {} };

async function readYml() {
  return (await readConfig(path.join(home, 'container-configs', 'acme.yml')))
    .config;
}

describe('runSync', () => {
  it('adds, resolves conflicts from the template, keeps local-only, seeds env', async () => {
    const result = await runSync({
      name: 'acme',
      template: 'pod',
      monocerosHome: home,
      prefer: 'template',
      logger: silent,
    });
    expect(result.status).toBe('updated');

    const cfg = await readYml();
    const refs = (cfg.features ?? []).map((f) => f.ref);
    // github-cli added; local-only kept; claude still present.
    expect(refs).toContain(GH);
    expect(refs).toContain('ghcr.io/x/local-only:1');
    expect(refs).toContain(CLAUDE);

    const claude = (cfg.features ?? []).find((f) => f.ref === CLAUDE)!;
    expect(claude.options?.['permissionMode']).toBe('auto'); // conflict -> template

    const pg = (cfg.services ?? []).find((s) => s.name === 'postgres')!;
    expect(pg.env?.['POSTGRES_DB']).toBe('pod'); // conflict -> template
    expect(pg.env?.['POSTGRES_PASSWORD']).toBe('${POSTGRES_PASSWORD}'); // added
    expect(pg.env?.['POSTGRES_USER']).toBe('me'); // local-only kept

    expect(cfg.aptPackages).toContain('ripgrep');

    // The ${VAR} the merge introduced is seeded into acme.env.
    const env = readEnvFile(path.join(home, 'container-configs', 'acme.env'));
    expect('POSTGRES_PASSWORD' in env).toBe(true);
  });

  it('resolves conflicts per attribute via the injected resolver', async () => {
    await runSync({
      name: 'acme',
      template: 'pod',
      monocerosHome: home,
      interactive: true,
      // Keep my DB name, but take the template's permission mode.
      askConflict: async (c) =>
        c.label.endsWith('POSTGRES_DB') ? 'mine' : 'template',
      logger: silent,
    });
    const cfg = await readYml();
    const claude = (cfg.features ?? []).find((f) => f.ref === CLAUDE)!;
    const pg = (cfg.services ?? []).find((s) => s.name === 'postgres')!;
    expect(claude.options?.['permissionMode']).toBe('auto');
    expect(pg.env?.['POSTGRES_DB']).toBe('mine');
  });

  it('aborts on conflicts when non-interactive and no --prefer is given', async () => {
    await expect(
      runSync({
        name: 'acme',
        template: 'pod',
        monocerosHome: home,
        interactive: false,
        logger: silent,
      }),
    ).rejects.toThrow(/differ between acme and the pod template/);
    // The yml is untouched after an abort.
    const cfg = await readYml();
    const claude = (cfg.features ?? []).find((f) => f.ref === CLAUDE)!;
    expect(claude.options?.['permissionMode']).toBe('confirm');
    expect((cfg.features ?? []).map((f) => f.ref)).not.toContain(GH);
  });

  it('creates a section as a list when the yml does not have it yet', async () => {
    // A yml with no services at all: the template's service must land as a
    // proper list entry, not a map merged under `services:`.
    await fs.writeFile(
      path.join(home, 'container-configs', 'acme.yml'),
      `schemaVersion: 1\nname: acme\nfeatures:\n  - ref: ${CLAUDE}\n`,
      'utf8',
    );
    await runSync({
      name: 'acme',
      template: 'pod',
      monocerosHome: home,
      prefer: 'template',
      logger: silent,
    });
    const raw = await fs.readFile(
      path.join(home, 'container-configs', 'acme.yml'),
      'utf8',
    );
    expect(raw).toMatch(/services:\n {2}- name: postgres/);
    // And it parses back as a one-service array.
    const cfg = await readYml();
    expect(cfg.services).toHaveLength(1);
    expect(cfg.services?.[0]?.name).toBe('postgres');
  });

  it('does not seed a ${VAR} that only appears in a comment', async () => {
    // A `${VAR}` literal in a comment must never be mistaken for a credential.
    await fs.writeFile(
      path.join(home, 'container-configs', 'acme.yml'),
      `schemaVersion: 1\nname: acme\n# credentials go behind \${NOT_A_REAL_VAR} in acme.env\nfeatures:\n  - ref: ${CLAUDE}\n`,
      'utf8',
    );
    await runSync({
      name: 'acme',
      template: 'pod',
      monocerosHome: home,
      prefer: 'template',
      logger: silent,
    });
    const env = readEnvFile(path.join(home, 'container-configs', 'acme.env'));
    expect('NOT_A_REAL_VAR' in env).toBe(false);
    // The real ref the template introduced is still seeded.
    expect('POSTGRES_PASSWORD' in env).toBe(true);
  });

  it('cancelling a conflict prompt leaves the yml untouched and writes no env', async () => {
    const ymlPath = path.join(home, 'container-configs', 'acme.yml');
    const before = await fs.readFile(ymlPath, 'utf8');
    await expect(
      runSync({
        name: 'acme',
        template: 'pod',
        monocerosHome: home,
        interactive: true,
        askConflict: async () => {
          throw new SyncAbortedError();
        },
        logger: silent,
      }),
    ).rejects.toBeInstanceOf(SyncAbortedError);
    // The yml is byte-for-byte what it was: no additions, no resolved conflicts.
    expect(await fs.readFile(ymlPath, 'utf8')).toBe(before);
    // And nothing was seeded into an env file.
    await expect(
      fs.access(path.join(home, 'container-configs', 'acme.env')),
    ).rejects.toThrow();
  });

  it('reports no-change when the yml already matches', async () => {
    await runSync({
      name: 'acme',
      template: 'pod',
      monocerosHome: home,
      prefer: 'template',
      logger: silent,
    });
    const again = await runSync({
      name: 'acme',
      template: 'pod',
      monocerosHome: home,
      prefer: 'template',
      logger: silent,
    });
    expect(again.status).toBe('no-change');
  });

  const ymlPath = () => path.join(home, 'container-configs', 'acme.yml');

  it('records the template it was synced to, so a later run needs no name', async () => {
    await runSync({
      name: 'acme',
      template: 'pod',
      monocerosHome: home,
      prefer: 'template',
      logger: silent,
    });
    const raw = await fs.readFile(ymlPath(), 'utf8');
    expect(raw).toMatch(/^template: pod$/m);
    expect((await readYml()).template).toBe('pod');
  });

  it('uses the template recorded in the yml when none is given', async () => {
    await fs.writeFile(
      ymlPath(),
      TARGET.replace('name: acme\n', 'name: acme\ntemplate: pod\n'),
      'utf8',
    );
    const result = await runSync({
      name: 'acme',
      monocerosHome: home,
      prefer: 'template',
      logger: silent,
    });
    expect(result.status).toBe('updated');
    const refs = ((await readYml()).features ?? []).map((f) => f.ref);
    expect(refs).toContain(GH); // the template's addition landed
  });

  it('errors with a hint when no template is given and the yml records none', async () => {
    await expect(
      runSync({ name: 'acme', monocerosHome: home, logger: silent }),
    ).rejects.toThrow(/does not record one yet/);
    // The yml is untouched.
    expect(await fs.readFile(ymlPath(), 'utf8')).toBe(TARGET);
  });

  it('repoints the workbench when a different template is named', async () => {
    // Start out recording `pod`.
    await fs.writeFile(
      ymlPath(),
      TARGET.replace('name: acme\n', 'name: acme\ntemplate: pod\n'),
      'utf8',
    );
    await fs.writeFile(
      path.join(home, 'templates', 'workbenches', 'pod2.yml'),
      TEMPLATE,
      'utf8',
    );
    await runSync({
      name: 'acme',
      template: 'pod2',
      monocerosHome: home,
      prefer: 'template',
      logger: silent,
    });
    const raw = await fs.readFile(ymlPath(), 'utf8');
    expect(raw).toMatch(/^template: pod2$/m);
    expect(raw).not.toMatch(/^template: pod$/m);
  });

  it('updates only the reference when the named template already matches', async () => {
    // Bring acme fully up to `pod`, then point it at an identical `pod2`.
    await runSync({
      name: 'acme',
      template: 'pod',
      monocerosHome: home,
      prefer: 'template',
      logger: silent,
    });
    await fs.writeFile(
      path.join(home, 'templates', 'workbenches', 'pod2.yml'),
      TEMPLATE,
      'utf8',
    );
    const result = await runSync({
      name: 'acme',
      template: 'pod2',
      monocerosHome: home,
      logger: silent,
    });
    expect(result.status).toBe('updated');
    const raw = await fs.readFile(ymlPath(), 'utf8');
    expect(raw).toMatch(/^template: pod2$/m);
  });

  it('leaves the pinned runtime alone when the template has the placeholder', async () => {
    // The workbench is pinned to 1.5.0; moving it is `upgrade`'s job.
    await runSync({
      name: 'acme',
      template: 'pod',
      monocerosHome: home,
      prefer: 'template',
      logger: silent,
    });
    expect((await readYml()).runtimeVersion).toBe('1.5.0');
  });

  it('keeps the comment above a section where it is', async () => {
    await fs.writeFile(
      ymlPath(),
      `schemaVersion: 1\nname: acme\nfeatures:\n  - ref: ${CLAUDE}\n    options:\n      permissionMode: auto\n\n# The servers.\nmcpServers:\n  - name: deepwiki\n`,
    );
    await runSync({
      name: 'acme',
      template: 'pod',
      monocerosHome: home,
      logger: silent,
    });
    expect(await fs.readFile(ymlPath(), 'utf8')).toMatch(
      /# The servers\.\nmcpServers:/,
    );
  });

  describe('the values a template brings', () => {
    const ROLES = `schemaVersion: 1
name: __MONOCEROS_NAME__
runtimeVersion: __MONOCEROS_RUNTIME_VERSION__
features:
  - ref: agent-roles
mcpServers:
  - name: github
    options:
      token: \${GITHUB_MCP_TOKEN}
`;
    const envFile = () =>
      readEnvFile(path.join(home, 'container-configs', 'acme.env'));
    const sync = async (opts: Partial<Parameters<typeof runSync>[0]> = {}) => {
      await fs.writeFile(
        path.join(home, 'templates', 'workbenches', 'roles.yml'),
        ROLES,
      );
      const asked: string[] = [];
      const lines: string[] = [];
      const log = (m: string) => void lines.push(m);
      await runSync({
        name: 'acme',
        template: 'roles',
        monocerosHome: home,
        logger: { info: log, success: log, warn: log },
        promptEnv: true,
        askEnvValue: async ({ envVar }) => {
          asked.push(envVar);
          return envVar === 'AGENT_ROLES_CLAUDE_PLANNER_MODEL' ? 'opus' : '';
        },
        ...opts,
      });
      return { asked, lines: lines.join('\n') };
    };

    it('are asked for, and the answers land in the env file', async () => {
      const { asked, lines } = await sync();
      expect(asked).toEqual([
        'AGENT_ROLES_CLAUDE_PLANNER_MODEL',
        'AGENT_ROLES_CLAUDE_PLANNER_EFFORT',
        'AGENT_ROLES_CLAUDE_DEVELOPER_MODEL',
        'AGENT_ROLES_CLAUDE_DEVELOPER_EFFORT',
        'AGENT_ROLES_CLAUDE_REVIEWER_MODEL',
        'AGENT_ROLES_CLAUDE_REVIEWER_EFFORT',
        'GITHUB_MCP_TOKEN',
      ]);
      expect(envFile().AGENT_ROLES_CLAUDE_PLANNER_MODEL).toBe('opus');
      expect(envFile().AGENT_ROLES_CLAUDE_PLANNER_EFFORT).toBe('');
      // the prompt's summary names the empty ones, not a second line
      expect(lines).not.toContain('Seeded');
    });

    it('are not asked for when the shared or the own env file has them', async () => {
      await fs.writeFile(
        path.join(home, 'monoceros-config.env'),
        'AGENT_ROLES_CLAUDE_REVIEWER_MODEL=fable\n',
      );
      await fs.writeFile(
        path.join(home, 'container-configs', 'acme.env'),
        'GITHUB_MCP_TOKEN=mine\n',
      );
      const { asked } = await sync();
      expect(asked).toHaveLength(5);
      expect(asked).not.toContain('AGENT_ROLES_CLAUDE_REVIEWER_MODEL');
      expect(envFile().GITHUB_MCP_TOKEN).toBe('mine');
    });

    it('are only named with --yes', async () => {
      const { asked, lines } = await sync({ promptEnv: undefined, yes: true });
      expect(asked).toEqual([]);
      expect(lines).toContain('AGENT_ROLES_CLAUDE_PLANNER_MODEL');
      expect(lines).toContain('fill in the values before the next apply');
    });
  });

  // An entry without a version means OpenCode 1. The version a template brings
  // is a move to a new major, so the builder decides it.
  it('does not move an OpenCode without a version to 2.x unasked', async () => {
    const ref = 'ghcr.io/getmonoceros/monoceros-features/opencode:1';
    const ymlFile = path.join(home, 'container-configs', 'acme.yml');
    await fs.writeFile(
      ymlFile,
      `schemaVersion: 1\nname: acme\nfeatures:\n  - ref: ${ref}\n    options:\n      theme: tokyonight\n`,
    );
    await fs.writeFile(
      path.join(home, 'templates', 'workbenches', 'pod.yml'),
      'schemaVersion: 1\nname: __MONOCEROS_NAME__\nfeatures:\n  - ref: opencode\n    options:\n      theme: tokyonight\n',
    );
    const version = async () =>
      (await readYml()).features?.[0]?.options?.['version'];
    const run = (prefer?: 'mine' | 'template') =>
      runSync({
        name: 'acme',
        template: 'pod',
        monocerosHome: home,
        yes: true,
        logger: silent,
        ...(prefer ? { prefer } : {}),
      });

    await expect(run()).rejects.toThrow(/version/);
    await run('mine');
    expect(await version()).toBeUndefined();
    await run('template');
    expect(await version()).toBe('2');
  });
});

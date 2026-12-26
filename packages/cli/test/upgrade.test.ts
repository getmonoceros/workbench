import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  runUpgrade,
  setRuntimeVersion,
  type UpgradeOptions,
} from '../src/upgrade/index.js';
import { upgradeServices } from '../src/upgrade/services.js';
import { SERVICE_CATALOG } from '../src/create/catalog.js';
import type { RunApplyOptions, RunApplyResult } from '../src/apply/index.js';
import type { DockerExec } from '../src/proxy/index.js';

/** Reports every `docker ps` query as running; everything else ok. */
const runningExec: DockerExec = (args) =>
  Promise.resolve(
    args[0] === 'ps'
      ? { stdout: 'cid123\n', stderr: '', exitCode: 0 }
      : { stdout: '', stderr: '', exitCode: 0 },
  );

describe('setRuntimeVersion', () => {
  it('replaces an existing runtimeVersion line, preserving the rest', () => {
    const yml = 'schemaVersion: 1\nruntimeVersion: 1.1.0\nname: demo\n';
    expect(setRuntimeVersion(yml, '1.2.0')).toBe(
      'schemaVersion: 1\nruntimeVersion: 1.2.0\nname: demo\n',
    );
  });

  it('inserts after schemaVersion when absent', () => {
    const yml = 'schemaVersion: 1\nname: demo\n';
    expect(setRuntimeVersion(yml, '1.1.0')).toBe(
      'schemaVersion: 1\nruntimeVersion: 1.1.0\nname: demo\n',
    );
  });

  it('prepends when neither field is present', () => {
    expect(setRuntimeVersion('name: demo\n', '1.1.0')).toBe(
      'runtimeVersion: 1.1.0\nname: demo\n',
    );
  });
});

/**
 * An entry without `ref` that no descriptor version wrote (a partial block,
 * or one from before #139 that was edited) keeps the image retag upgrade has
 * always done (ADR 0052).
 */
function setCuratedServiceImages(yml: string): {
  yml: string;
  changed: string[];
} {
  const { yml: out, results } = upgradeServices(yml);
  return {
    yml: out,
    changed: results.flatMap((r) =>
      r.kind === 'retagged' ? [`${r.from} → ${r.to}`] : [],
    ),
  };
}

describe('upgradeServices: the image retag for entries without ref', () => {
  const keycloak = SERVICE_CATALOG.keycloak!.image;
  const postgres = SERVICE_CATALOG.postgres!.image;

  it('pulls an outdated curated tag up to the catalog, keeping comments', () => {
    const yml = [
      'schemaVersion: 1',
      'name: demo',
      'services:',
      '  - name: keycloak',
      '    # a comment that must survive',
      '    image: quay.io/keycloak/keycloak:26.0',
      '    port: 8080',
      '',
    ].join('\n');
    const { yml: out, changed } = setCuratedServiceImages(yml);
    expect(out).toContain(`image: ${keycloak}`);
    expect(out).toContain('# a comment that must survive');
    expect(out).toContain('    port: 8080');
    expect(changed).toEqual([`quay.io/keycloak/keycloak:26.0 → ${keycloak}`]);
  });

  it('leaves an already-current tag untouched and reports no change', () => {
    const yml = `services:\n  - name: keycloak\n    image: ${keycloak}\n`;
    const { yml: out, changed } = setCuratedServiceImages(yml);
    expect(out).toBe(yml);
    expect(changed).toEqual([]);
  });

  it('leaves an image the builder chose alone - no catalog entry claims it', () => {
    const yml = 'services:\n  - name: weird\n    image: acme/weird:1.2.3\n';
    expect(setCuratedServiceImages(yml)).toEqual({ yml, changed: [] });
  });

  it('retags a renamed instance too - matched by repository, not name', () => {
    const yml =
      'services:\n  - name: identity\n    image: quay.io/keycloak/keycloak:26.0\n';
    const { yml: out, changed } = setCuratedServiceImages(yml);
    expect(out).toContain(`image: ${keycloak}`);
    expect(changed).toHaveLength(1);
  });

  it('retags every instance of the same repository', () => {
    const yml = [
      'services:',
      '  - name: db',
      '    image: postgres:9',
      '  - name: db2',
      '    image: postgres:9',
      '',
    ].join('\n');
    const { changed } = setCuratedServiceImages(yml);
    expect(changed).toEqual([
      `postgres:9 → ${postgres}`,
      `postgres:9 → ${postgres}`,
    ]);
  });

  it('never touches a commented-out example or an unindented key', () => {
    const yml = [
      'image: postgres:9',
      'services:',
      '  - name: db',
      '    # image: postgres:9',
      `    image: ${postgres}`,
      '',
    ].join('\n');
    expect(setCuratedServiceImages(yml)).toEqual({ yml, changed: [] });
  });

  it('does not mistake a registry port for a tag', () => {
    const yml =
      'services:\n  - name: x\n    image: registry.local:5000/postgres\n';
    expect(setCuratedServiceImages(yml)).toEqual({ yml, changed: [] });
  });
});

describe('runUpgrade', () => {
  let home: string;
  const messages: string[] = [];
  const logger = {
    info: (m: string) => messages.push(`info:${m}`),
    success: (m: string) => messages.push(`success:${m}`),
    warn: (m: string) => messages.push(`warn:${m}`),
  };
  const appliedWith: RunApplyOptions[] = [];
  const applyRunner = async (o: RunApplyOptions): Promise<RunApplyResult> => {
    appliedWith.push(o);
    return { containerExitCode: 0 } as unknown as RunApplyResult;
  };

  beforeEach(async () => {
    home = await mkdtemp(path.join(tmpdir(), 'monoceros-upgrade-'));
    await mkdir(path.join(home, 'container-configs'), { recursive: true });
    messages.length = 0;
    appliedWith.length = 0;
  });
  afterEach(async () => {
    await rm(home, { recursive: true, force: true });
  });

  function base(over: Partial<UpgradeOptions> = {}): UpgradeOptions {
    return {
      cliVersion: '9.9.9',
      monocerosHome: home,
      logger,
      applyRunner,
      fetchVersions: async () => ['1.0.0', '1.1.0', '1.2.0'],
      ...over,
    };
  }
  const ymlPath = (name: string) =>
    path.join(home, 'container-configs', `${name}.yml`);

  it('pins an explicit version into the yml and re-applies', async () => {
    await writeFile(ymlPath('demo'), 'schemaVersion: 1\nname: demo\n');
    const code = await runUpgrade(base({ name: 'demo', version: '1.2.0' }));
    expect(code).toBe(0);
    expect(await readFile(ymlPath('demo'), 'utf8')).toContain(
      'runtimeVersion: 1.2.0',
    );
    expect(appliedWith).toEqual([
      { name: 'demo', cliVersion: '9.9.9', monocerosHome: home, rebuild: true },
    ]);
  });

  it('writes the catalog service tag into the yml and reports it', async () => {
    await writeFile(
      ymlPath('demo'),
      [
        'schemaVersion: 1',
        'name: demo',
        'services:',
        '  - name: keycloak',
        '    image: quay.io/keycloak/keycloak:26.0',
        '',
      ].join('\n'),
    );
    await runUpgrade(base({ name: 'demo', version: '1.2.0' }));
    const written = await readFile(ymlPath('demo'), 'utf8');
    expect(written).toContain(`image: ${SERVICE_CATALOG.keycloak!.image}`);
    expect(written).toContain('runtimeVersion: 1.2.0');
    expect(messages.some((m) => m.includes('Retagged a service'))).toBe(true);
    const summary = messages.find((m) => m.startsWith('success:')) ?? '';
    expect(summary).toMatch(/services\s+images re-pulled \(1 retagged\)/);
  });

  it('writes the yml when only the service tag moved, not the runtime', async () => {
    await writeFile(
      ymlPath('demo'),
      [
        'schemaVersion: 1',
        'runtimeVersion: 1.2.0',
        'name: demo',
        'services:',
        '  - name: keycloak',
        '    image: quay.io/keycloak/keycloak:26.0',
        '',
      ].join('\n'),
    );
    await runUpgrade(base({ name: 'demo', version: '1.2.0' }));
    expect(await readFile(ymlPath('demo'), 'utf8')).toContain(
      `image: ${SERVICE_CATALOG.keycloak!.image}`,
    );
  });

  describe('a pinned language the new runtime no longer ships (ADR 0077)', () => {
    const notes = () => messages.filter((m) => m.includes('installed as a'));
    const upgradeNode = async (spec: string, from: string, to: string) => {
      await writeFile(
        ymlPath('demo'),
        `schemaVersion: 1\nruntimeVersion: ${from}\nname: demo\nlanguages:\n  - ${spec}\n`,
      );
      await runUpgrade(base({ name: 'demo', version: to }));
      return readFile(ymlPath('demo'), 'utf8');
    };

    it('says so and leaves the pin alone', async () => {
      const yml = await upgradeNode('node:22', '1.12.0', '1.13.0');
      expect(yml).toContain('- node:22');
      expect(notes()).toEqual([
        "warn:Runtime 1.13.0 ships Node.js 26, but 'demo' pins node:22, so Node.js 22 is now installed as a feature. " +
          'To use the one the runtime ships, run `monoceros add-language demo node:26`, then `monoceros apply demo`.',
      ]);
    });

    it('stays quiet when nothing changes for the builder', async () => {
      await upgradeNode('node', '1.12.0', '1.13.0');
      await upgradeNode('node:26', '1.12.0', '1.13.0');
      await upgradeNode('node:24', '1.12.0', '1.13.0');
      await upgradeNode('node:22', '1.11.0', '1.12.0');
      await upgradeNode('node:22', '1.13.0', '1.13.1');
      expect(notes()).toEqual([]);
    });
  });

  it('refreshes ALL containers (rebuild) and stamps the run when no name is given', async () => {
    await writeFile(ymlPath('alpha'), 'schemaVersion: 1\nname: alpha\n');
    await writeFile(ymlPath('beta'), 'schemaVersion: 1\nname: beta\n');
    const code = await runUpgrade(
      base({
        now: new Date('2026-06-10T00:00:00.000Z'),
        dockerExec: runningExec,
      }),
    );
    expect(code).toBe(0);
    expect(appliedWith.map((o) => o.name).sort()).toEqual(['alpha', 'beta']);
    expect(appliedWith.every((o) => o.rebuild === true)).toBe(true);
    // Last-upgrade timestamp recorded in machine state.
    const state = JSON.parse(
      await readFile(path.join(home, '.machine-state.json'), 'utf8'),
    );
    expect(state.lastUpgradeAt).toBe('2026-06-10T00:00:00.000Z');
    // And per workbench, so the apply nudge of each one counts on its own.
    expect(state.upgradedAt).toEqual({
      alpha: '2026-06-10T00:00:00.000Z',
      beta: '2026-06-10T00:00:00.000Z',
    });
  });

  it('global upgrade refreshes only running containers, skips stopped/unbuilt', async () => {
    await writeFile(ymlPath('alpha'), 'schemaVersion: 1\nname: alpha\n');
    await writeFile(ymlPath('beta'), 'schemaVersion: 1\nname: beta\n');
    // Only alpha is running (its containerDir path appears in the ps filter).
    const partialExec: DockerExec = (args) => {
      if (args[0] === 'ps') {
        const filter = args.find((a) => a.includes('local_folder')) ?? '';
        const running = filter.endsWith('/alpha');
        return Promise.resolve({
          stdout: running ? 'cid\n' : '',
          stderr: '',
          exitCode: 0,
        });
      }
      return Promise.resolve({ stdout: '', stderr: '', exitCode: 0 });
    };
    const code = await runUpgrade(base({ dockerExec: partialExec }));
    expect(code).toBe(0);
    expect(appliedWith.map((o) => o.name)).toEqual(['alpha']);
    const summary = messages.find((m) => m.startsWith('success:')) ?? '';
    expect(summary).toMatch(/skipped\s+1 not running \(beta\)/);
  });

  it('refuses a version without a name (cannot pin a base globally)', async () => {
    await expect(runUpgrade(base({ version: '1.2.0' }))).rejects.toThrow(
      /only be pinned for one container/,
    );
  });

  it('prints a summary (layers / base / services / pruned / recorded)', async () => {
    await writeFile(ymlPath('demo'), 'schemaVersion: 1\nname: demo\n');
    await runUpgrade(base({ name: 'demo' }));
    const summary = messages.find((m) => m.startsWith('success:')) ?? '';
    // "layers", not "tools": since ADR 0054 the CLI tools are refreshed by every
    // apply, and what the rebuild moves is the rest of what a feature installed.
    expect(summary).toMatch(/layers\s+rebuilt/);
    expect(summary).toMatch(/base\s+1\.2\.0 \(1 bumped\)/);
    expect(summary).toMatch(/services\s+images re-pulled/);
    expect(summary).toMatch(/pruned\s+nothing stale/);
    expect(summary).toMatch(/recorded\s+\d{4}-\d\d-\d\d \d\d:\d\d UTC/);
  });

  it('pins to the latest published version when none is given', async () => {
    await writeFile(
      ymlPath('demo'),
      'schemaVersion: 1\nruntimeVersion: 1.0.0\nname: demo\n',
    );
    const code = await runUpgrade(base({ name: 'demo' }));
    expect(code).toBe(0);
    expect(await readFile(ymlPath('demo'), 'utf8')).toContain(
      'runtimeVersion: 1.2.0',
    );
  });

  it('--list prints available versions and does not apply', async () => {
    const code = await runUpgrade(base({ list: true }));
    expect(code).toBe(0);
    expect(appliedWith).toHaveLength(0);
    expect(messages.join('\n')).toMatch(/1\.0\.0[\s\S]*1\.1\.0[\s\S]*1\.2\.0/);
  });

  it('rejects an invalid version string', async () => {
    await writeFile(ymlPath('demo'), 'schemaVersion: 1\nname: demo\n');
    await expect(
      runUpgrade(base({ name: 'demo', version: 'latest' })),
    ).rejects.toThrow(/Invalid version/);
  });

  it('errors when the config does not exist', async () => {
    await expect(
      runUpgrade(base({ name: 'nope', version: '1.1.0' })),
    ).rejects.toThrow(/No such config/);
  });
});

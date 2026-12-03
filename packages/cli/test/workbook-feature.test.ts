import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  satisfies,
  unmetFeatureRequirements,
} from '../src/apply/feature-requires.js';
import { loadDescriptorCatalogSync } from '../src/catalog/load-sync.js';
import { buildPostCreateScript } from '../src/create/scaffold.js';
import type { CreateOptions } from '../src/create/types.js';
import {
  renderDynamicConfig,
  syncDynamicConfig,
} from '../src/proxy/dynamic.js';
import { generateAgentsMd } from '../src/briefing/agents-md.js';
import { generateConventionsMd } from '../src/briefing/conventions-md.js';
import { parseFeatureStatus } from '../src/status/index.js';
import {
  listWorkbooks,
  provisionWorkbooks,
  readGitIdentity,
} from '../src/workbook/provision.js';

const WORKBOOK_REF = 'ghcr.io/getmonoceros/monoceros-features/workbook:1';

let home: string;
const root = () => path.join(home, 'container', 'acme');

async function mkWorkbook(project: string): Promise<void> {
  await fs.mkdir(path.join(root(), 'projects', project, '.workbook'), {
    recursive: true,
  });
}

async function launch(app: string): Promise<{
  targets: { port: number; cwd: string; env: Record<string, string> }[];
}> {
  return JSON.parse(
    await fs.readFile(
      path.join(root(), '.monoceros', 'apps', app, 'launch.json'),
      'utf8',
    ),
  );
}

beforeEach(async () => {
  home = mkdtempSync(path.join(tmpdir(), 'mono-workbook-'));
  await fs.mkdir(path.join(root(), '.monoceros'), { recursive: true });
  await fs.writeFile(
    path.join(root(), '.monoceros', 'gitconfig'),
    '[user]\n\tname = Mara Meyer\n\temail = mara@example.com\n',
  );
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

describe('provisionWorkbooks (#157)', () => {
  const base = {
    name: 'acme',
    get home() {
      return home;
    },
    repos: [],
    declaredPorts: [],
    enabled: true,
  };

  it('starts no viewer for a project without a Workbook', async () => {
    await fs.mkdir(path.join(root(), 'projects', 'plain'), { recursive: true });
    const res = await provisionWorkbooks({ ...base, home });
    expect(res.workbooks).toEqual([]);
  });

  it('gives every Workbook its own managed app and port, skipping used ports', async () => {
    await mkWorkbook('shop');
    await mkWorkbook('web');
    await fs.mkdir(path.join(root(), 'projects', 'api', '.monoceros'), {
      recursive: true,
    });
    await fs.writeFile(
      path.join(root(), 'projects', 'api', '.monoceros', 'launch.json'),
      JSON.stringify({ targets: [{ name: 'dev', command: 'x', port: 47001 }] }),
    );
    const res = await provisionWorkbooks({
      ...base,
      home,
      declaredPorts: [47000],
    });
    expect(res.workbooks).toEqual([
      { project: 'shop', app: 'workbook-shop', port: 47002 },
      { project: 'web', app: 'workbook-web', port: 47003 },
    ]);
    const cfg = await launch('workbook-shop');
    expect(cfg.targets[0]!.env).toEqual({
      WORKBOOK_DIR: '/workspaces/acme/projects/shop/.workbook',
      HOST: '0.0.0.0',
      PORT: '47002',
      WORKBOOK_ME: 'Mara Meyer,mara@example.com',
    });
    expect(cfg.targets[0]!.cwd).toBe(
      '/usr/local/lib/node_modules/@getmonoceros/workbook',
    );
  });

  it('keeps an assigned port across applies', async () => {
    await mkWorkbook('web');
    await provisionWorkbooks({ ...base, home });
    await mkWorkbook('admin');
    const res = await provisionWorkbooks({ ...base, home });
    // `admin` sorts first, but `web` keeps the port it already had.
    expect(res.workbooks).toEqual([
      { project: 'admin', app: 'workbook-admin', port: 47001 },
      { project: 'web', app: 'workbook-web', port: 47000 },
    ]);
  });

  it('finds a Workbook at a nested repository path and takes its identity', async () => {
    await mkWorkbook('apps/web');
    const res = await provisionWorkbooks({
      ...base,
      home,
      repos: [
        {
          url: 'https://example.com/web.git',
          path: 'apps/web',
          gitUser: { name: 'Bot', email: 'bot@example.com' },
        },
      ],
    });
    expect(res.workbooks.map((w) => w.app)).toEqual(['workbook-apps-web']);
    expect(
      (await launch('workbook-apps-web')).targets[0]!.env.WORKBOOK_ME,
    ).toBe('Bot,bot@example.com');
  });

  it('drops the viewer of a Workbook that is gone, and all of them without the feature', async () => {
    await mkWorkbook('shop');
    await mkWorkbook('web');
    await provisionWorkbooks({ ...base, home });
    await fs.rm(path.join(root(), 'projects', 'web'), { recursive: true });
    let res = await provisionWorkbooks({ ...base, home });
    expect(res.removed).toEqual(['workbook-web']);
    expect((await listWorkbooks('acme', home)).map((w) => w.project)).toEqual([
      'shop',
    ]);
    res = await provisionWorkbooks({ ...base, home, enabled: false });
    expect(res.removed).toEqual(['workbook-shop']);
    expect(await listWorkbooks('acme', home)).toEqual([]);
    // The Workbook itself is never touched.
    await fs.access(path.join(root(), 'projects', 'shop', '.workbook'));
  });

  it('reads the identity from a git config file', async () => {
    expect(
      await readGitIdentity(path.join(root(), '.monoceros', 'gitconfig')),
    ).toEqual({ name: 'Mara Meyer', email: 'mara@example.com' });
  });
});

describe('managed routes (ADR 0069)', () => {
  it('renders nothing new without a managed process', () => {
    expect(renderDynamicConfig('acme', [3000])).toBe(
      renderDynamicConfig('acme', [3000], [], []),
    );
  });

  it('routes a managed process by its app name to the workspace', () => {
    const yaml = renderDynamicConfig(
      'acme',
      [],
      [],
      [{ app: 'workbook-shop', port: 47000 }],
    );
    expect(yaml).toContain('rule: "Host(`acme-workbook-shop.localhost`)"');
    expect(yaml).toContain('- url: "http://acme:47000"');
  });

  it('keeps the routes file while a managed process is left', async () => {
    await mkWorkbook('shop');
    await provisionWorkbooks({
      name: 'acme',
      home,
      repos: [],
      declaredPorts: [],
      enabled: true,
    });
    expect(await syncDynamicConfig('acme', [], { monocerosHome: home })).toBe(
      true,
    );
    const file = path.join(home, 'traefik', 'dynamic', 'acme.yml');
    expect(await fs.readFile(file, 'utf8')).toContain('acme-workbook-shop');
  });
});

describe('feature requires (ADR 0070)', () => {
  const requiresOf = () => ({
    runtime: '1.12.0',
    languages: { node: '>=22.22' },
  });
  const input = {
    name: 'acme',
    features: [WORKBOOK_REF],
    languages: [] as string[],
    runtimeVersion: '1.12.0',
    requiresOf,
  };

  it('passes on the runtime Node and a new enough runtime', () => {
    expect(unmetFeatureRequirements(input)).toEqual([]);
  });

  it('names the feature, the condition and the fix', () => {
    const unmet = unmetFeatureRequirements({
      ...input,
      runtimeVersion: '1.11.3',
      languages: ['node:20'],
    });
    expect(unmet).toEqual([
      expect.stringMatching(
        /workbook feature needs runtime 1\.12\.0.*pins 1\.11\.3.*monoceros upgrade acme/,
      ),
      expect.stringMatching(
        /workbook feature needs node >=22\.22.*node:20.*monoceros add-language acme node:<version>/,
      ),
    ]);
  });

  it('does not check the runtime while an override image replaces it', () => {
    expect(
      unmetFeatureRequirements({
        ...input,
        runtimeVersion: '1.11.3',
        runtimeOverride: 'monoceros-runtime:dev',
      }),
    ).toEqual([]);
  });

  it('reads a major-only version as the newest release in it', () => {
    expect(satisfies('22', '>=22.22')).toBe(true);
    expect(satisfies('24', '>=22.22 <26')).toBe(true);
    expect(satisfies('20', '>=22.22')).toBe(false);
    expect(satisfies('22.21.0', '>=22.22')).toBe(false);
    expect(satisfies('lts', '>=22.22')).toBe(true);
    expect(satisfies('22.4.1', '=22')).toBe(true);
  });

  it('the catalog descriptor declares it', () => {
    const c = loadDescriptorCatalogSync().get('workbook');
    expect(c?.descriptor.feature?.requires).toEqual(requiresOf());
  });
});

describe('the Workbook worktree after the clone (#158)', () => {
  const opts: CreateOptions = {
    name: 'acme',
    languages: [],
    services: [],
    repos: [{ url: 'https://example.com/shop.git', path: 'shop' }],
  };

  it('checks out origin/workbook as .workbook with a plain worktree add', () => {
    const script = buildPostCreateScript({
      ...opts,
      features: { [WORKBOOK_REF]: {} },
    });
    expect(script).toContain(
      'git -C "projects/shop" rev-parse -q --verify refs/remotes/origin/workbook',
    );
    expect(script).toContain(
      'git -C "projects/shop" worktree add .workbook workbook',
    );
    expect(script).not.toContain('--relative-paths');
    // after the clone, not before
    expect(script.indexOf('worktree add')).toBeGreaterThan(
      script.indexOf('git clone'),
    );
  });

  it('leaves a repository alone without the workbook feature', () => {
    expect(buildPostCreateScript(opts)).not.toContain('worktree add');
  });
});

describe('briefing', () => {
  const workbooks = [{ project: 'shop', app: 'workbook-shop' }];

  it('lists every Workbook with its address', () => {
    const md = generateAgentsMd({
      containerName: 'acme',
      languages: [],
      services: [],
      features: [],
      repos: [],
      ports: [],
      workbooks,
    });
    expect(md).toContain(
      '- `projects/shop/.workbook/` → http://acme-workbook-shop.localhost',
    );
  });

  it('tells the agent to commit its Workbook edits, only with Workbooks', () => {
    expect(generateConventionsMd({ containerName: 'acme', workbooks })).toMatch(
      /Workbook-Change:/,
    );
    expect(generateConventionsMd({ containerName: 'acme', workbooks })).toMatch(
      /Build in roadmap order/,
    );
    // A session asked about the order in conversation read no skill and
    // sorted by id, stories and tasks mixed up: the briefing names `order`.
    expect(generateConventionsMd({ containerName: 'acme', workbooks })).toMatch(
      /That order is `order` in `roadmap.yml`/,
    );
    expect(generateConventionsMd({ containerName: 'acme', workbooks })).toMatch(
      /`planning-stories-tasks-workbook` skill/,
    );
    expect(generateConventionsMd({ containerName: 'acme' })).not.toMatch(
      /Workbook/,
    );
  });
});

describe('status.d output', () => {
  it('splits per script into label and detail', () => {
    expect(
      parseFeatureStatus(
        '@@ empty\n@@ workbook\nshop\tin sync with origin/workbook\napps/web\t2 local, 1 incoming\n',
      ),
    ).toEqual([
      {
        feature: 'workbook',
        rows: [
          { label: 'shop', detail: 'in sync with origin/workbook' },
          { label: 'apps/web', detail: '2 local, 1 incoming' },
        ],
      },
    ]);
  });
});

// The runtime's lookup of a managed app, lifted out of monoceros-ctl.sh and
// run against a scratch workspace (no /proc needed, so on any platform).
describe('monoceros-ctl: managed apps (ADR 0069)', () => {
  const ctl = readFileSync(
    path.join(
      fileURLToPath(new URL('../../..', import.meta.url)),
      'images/runtime/monoceros-ctl.sh',
    ),
    'utf8',
  );
  const fn = (name: string) => {
    const start = ctl.indexOf(`\n${name}() {`);
    return ctl.slice(start + 1, ctl.indexOf('\n}\n', start) + 2);
  };

  it('finds a launch config under .monoceros/apps, a project one first', () => {
    const ws = mkdtempSync(path.join(tmpdir(), 'mono-ctl-'));
    try {
      const script = [
        'set -euo pipefail',
        `WS=${JSON.stringify(ws)}; NAME=acme`,
        ...['app_dir', 'launch_json', 'target_url'].map(fn),
        ctl.slice(ctl.indexOf('\nis_managed()') + 1).split('\n')[0],
        'mkdir -p "$WS/.monoceros/apps/workbook-shop" "$WS/projects/web/.monoceros"',
        'touch "$WS/.monoceros/apps/workbook-shop/launch.json" "$WS/projects/web/.monoceros/launch.json"',
        'echo "$(launch_json workbook-shop)"; echo "$(target_url workbook-shop 47000)"',
        'echo "$(launch_json web)"; echo "$(target_url web 3000)"',
        'mkdir -p "$WS/.monoceros/apps/web"; touch "$WS/.monoceros/apps/web/launch.json"',
        'echo "$(launch_json web)"',
      ].join('\n');
      const r = spawnSync('bash', ['-c', script], { encoding: 'utf8' });
      expect(r.stderr).toBe('');
      expect(r.stdout.replaceAll(ws, '$WS').trim().split('\n')).toEqual([
        '$WS/.monoceros/apps/workbook-shop/launch.json',
        'http://acme-workbook-shop.localhost',
        '$WS/projects/web/.monoceros/launch.json',
        'http://acme-3000.localhost',
        '$WS/projects/web/.monoceros/launch.json',
      ]);
    } finally {
      rmSync(ws, { recursive: true, force: true });
    }
  });
});

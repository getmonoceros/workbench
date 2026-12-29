import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
  promises as fs,
} from 'node:fs';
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
import {
  appsScript,
  parseAppsOutput,
  provisionFeatureProcesses,
  readManagedProcesses,
  type AppsOutput,
} from '../src/features/processes.js';
import { readFeatureBriefings } from '../src/features/briefing.js';
import { parseFeatureStatus } from '../src/status/index.js';

// The generic hooks a feature drops into the image (ADR 0074), and the
// managed processes, routes and requirements they build on (ADR 0069 to 0071).
// No feature by name: `notes` stands for any feature that runs a server.

let home: string;
const root = () => path.join(home, 'container', 'acme');

async function launch(app: string): Promise<{
  description?: string;
  targets: {
    name: string;
    command: string;
    port: number;
    cwd?: string;
    env: Record<string, string>;
  }[];
}> {
  return JSON.parse(
    await fs.readFile(
      path.join(root(), '.monoceros', 'apps', app, 'launch.json'),
      'utf8',
    ),
  );
}

const decl = (name: string, extra: Record<string, unknown> = {}) =>
  `notes\t${JSON.stringify({ name, command: 'notes-server', ...extra })}`;

const declared = (...lines: string[]): AppsOutput =>
  parseAppsOutput(lines.join('\n') + '\n');

beforeEach(async () => {
  home = mkdtempSync(path.join(tmpdir(), 'mono-hooks-'));
  await fs.mkdir(path.join(root(), '.monoceros'), { recursive: true });
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

describe('apps.d output', () => {
  it('reads one declaration per line, with the feature it came from', () => {
    const out = declared(
      decl('notes-shop', {
        cwd: '/opt/notes',
        env: { NOTES_DIR: '/x' },
        description: 'the notes of shop',
      }),
    );
    expect(out).toEqual({
      wanted: [
        {
          feature: 'notes',
          name: 'notes-shop',
          command: 'notes-server',
          cwd: '/opt/notes',
          env: { NOTES_DIR: '/x' },
          description: 'the notes of shop',
        },
      ],
      failed: [],
      problems: [],
    });
  });

  it('marks a failed script, and refuses names outside the feature or broken lines', () => {
    const out = parseAppsOutput(
      [
        'notes\t!',
        `notes\t${JSON.stringify({ name: 'other-x', command: 'y' })}`,
        `notes\t${JSON.stringify({ name: 'notes-Bad', command: 'y' })}`,
        `notes\t${JSON.stringify({ name: 'notes-x' })}`,
        'notes\tnot json',
        decl('notes-a'),
        decl('notes-a'),
      ].join('\n'),
    );
    expect(out.failed).toEqual(['notes']);
    expect(out.wanted.map((w) => w.name)).toEqual(['notes-a']);
    expect(out.problems).toEqual([
      'The apps hook of the notes feature failed, so Monoceros keeps its processes as they are.',
      'The notes feature declared a process Monoceros cannot run: its name other-x does not start with notes-.',
      'The notes feature declared a process Monoceros cannot run: its name "notes-Bad" may only contain lowercase letters, digits and hyphens.',
      'The notes feature declared a process Monoceros cannot run: notes-x has no command.',
      'The notes feature declared a process that is not JSON, so Monoceros skips it: not json',
      'The notes feature declared notes-a twice; Monoceros runs it once.',
    ]);
  });

  it('runs every script from the workspace and prefixes its lines', () => {
    const hooks = mkdtempSync(path.join(tmpdir(), 'mono-apps-d-'));
    try {
      const ws = path.join(home, 'ws');
      mkdirSync(ws);
      writeFileSync(
        path.join(hooks, 'notes.sh'),
        `printf '{"name":"notes-%s","command":"x"}\\n' "$(basename "$PWD")"\n`,
      );
      writeFileSync(path.join(hooks, 'broken.sh'), 'exit 3\n');
      const r = spawnSync('bash', ['-c', appsScript(ws, hooks)], {
        encoding: 'utf8',
      });
      expect(r.status).toBe(0);
      expect(r.stdout).toBe(
        'broken\t!\nnotes\t{"name":"notes-ws","command":"x"}\n',
      );
    } finally {
      rmSync(hooks, { recursive: true, force: true });
    }
  });
});

describe('provisionFeatureProcesses (ADR 0069, 0074)', () => {
  const provision = (apps: AppsOutput, declaredPorts: number[] = []) =>
    provisionFeatureProcesses({ name: 'acme', home, declaredPorts, apps });

  it('gives every declared process a launch config and a port, skipping used ports', async () => {
    await fs.mkdir(path.join(root(), 'projects', 'api', '.monoceros'), {
      recursive: true,
    });
    await fs.writeFile(
      path.join(root(), 'projects', 'api', '.monoceros', 'launch.json'),
      JSON.stringify({ targets: [{ name: 'dev', command: 'x', port: 47001 }] }),
    );
    const res = await provision(
      declared(
        decl('notes-shop', {
          cwd: '/opt/notes',
          env: { NOTES_DIR: '/x', PORT: '1' },
          description: 'the notes of shop',
        }),
        decl('notes-web'),
      ),
      [47000],
    );
    expect(res).toEqual({
      processes: ['notes-shop', 'notes-web'],
      added: ['notes-shop', 'notes-web'],
      removed: [],
    });
    const cfg = await launch('notes-shop');
    expect(cfg.description).toBe('the notes of shop');
    expect(cfg.targets[0]).toMatchObject({
      name: 'server',
      command: 'notes-server',
      cwd: '/opt/notes',
      port: 47002,
      // The port is the workbench's to give, whatever the script said.
      env: { NOTES_DIR: '/x', HOST: '0.0.0.0', PORT: '47002' },
    });
    expect((await launch('notes-web')).targets[0]!.port).toBe(47003);
  });

  it('keeps an assigned port across applies', async () => {
    await provision(declared(decl('notes-web')));
    const res = await provision(
      declared(decl('notes-admin'), decl('notes-web')),
    );
    expect(res.added).toEqual(['notes-admin']);
    // `admin` sorts first, but `web` keeps the port it already had.
    expect((await launch('notes-web')).targets[0]!.port).toBe(47000);
    expect((await launch('notes-admin')).targets[0]!.port).toBe(47001);
  });

  it('removes a process no script declares, but keeps those of a failed script', async () => {
    const stopped: string[] = [];
    await provision(declared(decl('notes-shop'), decl('notes-web')));
    let res = await provisionFeatureProcesses({
      name: 'acme',
      home,
      declaredPorts: [],
      apps: parseAppsOutput('notes\t!\n'),
      onRemove: async (app) => void stopped.push(app),
    });
    expect(res.removed).toEqual([]);
    res = await provisionFeatureProcesses({
      name: 'acme',
      home,
      declaredPorts: [],
      apps: declared(decl('notes-shop')),
      onRemove: async (app) => void stopped.push(app),
    });
    expect(res.removed).toEqual(['notes-web']);
    expect(stopped).toEqual(['notes-web']);
    res = await provision(parseAppsOutput(''));
    expect(res.removed).toEqual(['notes-shop']);
    expect(await readManagedProcesses(root())).toEqual([]);
  });

  it('reads the processes back for the briefing', async () => {
    await provision(
      declared(decl('notes-shop', { description: 'the notes of shop' })),
    );
    expect(await readManagedProcesses(root())).toEqual([
      { app: 'notes-shop', port: 47000, description: 'the notes of shop' },
    ]);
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
      [{ app: 'notes-shop', port: 47000 }],
    );
    expect(yaml).toContain('rule: "Host(`acme-notes-shop.localhost`)"');
    expect(yaml).toContain('- url: "http://acme:47000"');
  });

  it('keeps the routes file while a managed process is left', async () => {
    await provisionFeatureProcesses({
      name: 'acme',
      home,
      declaredPorts: [],
      apps: declared(decl('notes-shop')),
    });
    expect(await syncDynamicConfig('acme', [], { monocerosHome: home })).toBe(
      true,
    );
    const file = path.join(home, 'traefik', 'dynamic', 'acme.yml');
    expect(await fs.readFile(file, 'utf8')).toContain('acme-notes-shop');
  });
});

describe('feature requires (ADR 0070)', () => {
  const requiresOf = () => ({
    runtime: '1.12.0',
    languages: { node: '>=22.22' },
  });
  const input = {
    name: 'acme',
    features: ['ghcr.io/getmonoceros/monoceros-features/notes:1'],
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
        /notes feature needs runtime 1\.12\.0.*pins 1\.11\.3.*monoceros upgrade acme/,
      ),
      expect.stringMatching(
        /notes feature needs node >=22\.22.*node:20.*monoceros add-language acme node:<version>/,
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
    expect(c?.descriptor.feature?.requires).toEqual({
      ...requiresOf(),
      mcpServers: ['monoceros-docs'],
    });
  });
});

describe('post-clone.d and briefing.d in post-create.sh (ADR 0074)', () => {
  const opts: CreateOptions = {
    name: 'acme',
    languages: [],
    services: [],
    repos: [
      { url: 'https://example.com/shop.git', path: 'shop' },
      { url: 'https://example.com/web.git', path: 'apps/web' },
    ],
  };

  it('runs the post-clone hooks for every repository, after its clone', () => {
    const script = buildPostCreateScript(opts);
    expect(script).toContain('/usr/local/share/monoceros/post-clone.d/*.sh');
    expect(script).toContain('bash "$hook" "$PWD/$1"');
    for (const p of ['shop', 'apps/web']) {
      const call = script.indexOf(`run_post_clone "projects/${p}"`);
      expect(call).toBeGreaterThan(
        script.indexOf(
          `git clone "https://example.com/${p.split('/').pop()}.git" "projects/${p}"`,
        ),
      );
    }
    expect(script).not.toContain('worktree add');
  });

  it('keeps what the briefing hooks print, last, after the clones', () => {
    const script = buildPostCreateScript(opts);
    const loop = script.indexOf(
      'for hook in /usr/local/share/monoceros/briefing.d/*.sh; do',
    );
    expect(loop).toBeGreaterThan(script.lastIndexOf('run_post_clone "'));
    expect(loop).toBeGreaterThan(script.indexOf('refresh.d/*.sh'));
    expect(script).toContain(
      'out="/workspaces/acme/.monoceros/feature-briefing/$(basename "$hook" .sh).md"',
    );
  });

  it('runs a post-clone hook and survives a failing one', () => {
    const ws = realpathSync(
      mkdtempSync(path.join(tmpdir(), 'mono-post-clone-')),
    );
    const share = path.join(ws, 'share');
    try {
      mkdirSync(path.join(share, 'post-clone.d'), { recursive: true });
      mkdirSync(path.join(ws, 'projects', 'shop', '.git'), { recursive: true });
      writeFileSync(
        path.join(share, 'post-clone.d', 'a.sh'),
        'echo "a:$1" >>"$PWD/seen"; exit 1\n',
      );
      writeFileSync(
        path.join(share, 'post-clone.d', 'b.sh'),
        'echo "b:$1" >>"$PWD/seen"\n',
      );
      const script = buildPostCreateScript({
        ...opts,
        repos: [{ url: 'https://example.com/shop.git', path: 'shop' }],
      });
      const start = script.indexOf('run_post_clone() {');
      const fnText = script.slice(start, script.indexOf('\n}\n', start) + 3);
      const r = spawnSync(
        'bash',
        [
          '-c',
          `${fnText.replaceAll('/usr/local/share/monoceros', share)}\nrun_post_clone projects/shop\nrun_post_clone projects/none`,
        ],
        { cwd: ws, encoding: 'utf8' },
      );
      expect(r.status).toBe(0);
      expect(r.stderr).toContain(
        'The post-clone hook of the a feature failed for',
      );
      expect(readFileSync(path.join(ws, 'seen'), 'utf8')).toBe(
        `a:${ws}/projects/shop\nb:${ws}/projects/shop\n`,
      );
    } finally {
      rmSync(ws, { recursive: true, force: true });
    }
  });
});

describe('briefing', () => {
  const base = {
    containerName: 'acme',
    languages: [],
    services: [],
    features: [],
    repos: [],
    ports: [],
  };

  it('lists every feature process with its address and description', () => {
    const md = generateAgentsMd({
      ...base,
      processes: [
        { app: 'notes-shop', port: 47000, description: 'the notes of shop' },
      ],
    });
    expect(md).toContain('### Processes the features run');
    expect(md).toContain(
      '- `notes-shop` → http://acme-notes-shop.localhost: the notes of shop',
    );
    expect(md).toContain('`monoceros apply acme` on the host does that');
    expect(generateAgentsMd(base)).not.toContain('Processes the features run');
  });

  it("puts each feature's own text into conventions.md", () => {
    const md = generateConventionsMd({
      containerName: 'acme',
      featureBriefings: [{ feature: 'notes', text: '- Commit your notes.\n' }],
    });
    expect(md).toContain('## notes\n\n- Commit your notes.\n');
    expect(generateConventionsMd({ containerName: 'acme' })).not.toContain(
      '## ',
    );
  });

  it('reads the kept briefing outputs, skipping empty ones', async () => {
    const dir = path.join(root(), '.monoceros', 'feature-briefing');
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'notes.md'), 'Commit your notes.\n');
    await fs.writeFile(path.join(dir, 'quiet.md'), '\n');
    expect(await readFeatureBriefings(root())).toEqual([
      { feature: 'notes', text: 'Commit your notes.' },
    ]);
  });
});

describe('status.d output', () => {
  it('splits per script into label and detail', () => {
    expect(
      parseFeatureStatus(
        '@@ empty\n@@ notes\nshop\tin sync\napps/web\t2 local, 1 incoming\n',
      ),
    ).toEqual([
      {
        feature: 'notes',
        rows: [
          { label: 'shop', detail: 'in sync' },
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
        ...[
          'app_dir',
          'launch_json',
          'route_info',
          'project_routed',
          'target_urls',
        ].map(fn),
        ctl.slice(ctl.indexOf('\nis_managed()') + 1).split('\n')[0],
        'mkdir -p "$WS/.monoceros/apps/notes-shop" "$WS/projects/web/.monoceros"',
        'touch "$WS/.monoceros/apps/notes-shop/launch.json" "$WS/projects/web/.monoceros/launch.json"',
        'echo "$(launch_json notes-shop)"; echo "$(target_urls notes-shop 47000)"',
        'echo "$(launch_json web)"',
        'mkdir -p "$WS/.monoceros/apps/web"; touch "$WS/.monoceros/apps/web/launch.json"',
        'echo "$(launch_json web)"',
      ].join('\n');
      const r = spawnSync('bash', ['-c', script], { encoding: 'utf8' });
      expect(r.stderr).toBe('');
      expect(r.stdout.replaceAll(ws, '$WS').trim().split('\n')).toEqual([
        '$WS/.monoceros/apps/notes-shop/launch.json',
        'http://acme-notes-shop.localhost',
        '$WS/projects/web/.monoceros/launch.json',
        '$WS/projects/web/.monoceros/launch.json',
      ]);
    } finally {
      rmSync(ws, { recursive: true, force: true });
    }
  });

  // A real run emptied a project and built another app in it. The old server
  // still ran under the same target name, `start` said "already running", and
  // nothing listened on the new port.
  it('notices a launch config that changed under a running target', () => {
    const ws = mkdtempSync(path.join(tmpdir(), 'mono-ctl-'));
    try {
      const config = (target: Record<string, unknown>) =>
        `echo '${JSON.stringify({ targets: [{ name: 'web', ...target }] })}' >"$(launch_json a)"`;
      const check = (label: string) =>
        `if target_changed a web "$WS/pid"; then echo "${label} changed"; else echo "${label} same"; fi`;
      const script = [
        'set -euo pipefail',
        `WS=${JSON.stringify(ws)}; NAME=acme`,
        ...['app_dir', 'launch_json', 'target_stamp', 'target_changed'].map(fn),
        ctl.slice(ctl.indexOf('\nis_managed()') + 1).split('\n')[0],
        'mkdir -p "$WS/projects/a/.monoceros"',
        config({ command: 'npm start', port: 3000 }),
        'echo "1 2 $(target_stamp a web)" >"$WS/pid"',
        check('untouched'),
        config({
          command: 'npm start',
          port: 3000,
          readyTimeout: 60,
          default: true,
        }),
        check('timeout'),
        config({ command: 'npm start', port: 4173 }),
        check('port'),
        config({ command: 'npm run dev', port: 3000 }),
        check('command'),
        // Written by an older runtime: says nothing, so the server stays up.
        'echo "1 2" >"$WS/pid"',
        check('unstamped'),
      ].join('\n');
      const r = spawnSync('bash', ['-c', script], { encoding: 'utf8' });
      expect(r.stderr).toBe('');
      expect(r.stdout.trim().split('\n')).toEqual([
        'untouched same',
        'timeout same',
        'port changed',
        'command changed',
        'unstamped same',
      ]);
    } finally {
      rmSync(ws, { recursive: true, force: true });
    }
  });

  // An app that ran under its project address was announced as
  // http://acme-3000.localhost, a host only `add-port` creates.
  it('prints the addresses that exist, with and without add-port', () => {
    const ws = mkdtempSync(path.join(tmpdir(), 'mono-ctl-'));
    try {
      const launch = (dir: string, ports: (number | null)[]) =>
        [
          `mkdir -p "$WS/projects/${dir}/.monoceros"`,
          `echo '${JSON.stringify({
            targets: ports.map((port, i) => ({
              name: `t${i}`,
              command: 'x',
              ...(port ? { port } : {}),
            })),
          })}' >"$WS/projects/${dir}/.monoceros/launch.json"`,
        ].join('\n');
      const info = (routes: object) =>
        `echo '${JSON.stringify(routes)}' >"$WS/.monoceros/routes.json"`;
      const script = [
        'set -euo pipefail',
        `WS=${JSON.stringify(ws)}; NAME=acme`,
        ...[
          'app_dir',
          'launch_json',
          'route_info',
          'project_routed',
          'target_urls',
        ].map(fn),
        ctl.slice(ctl.indexOf('\nis_managed()') + 1).split('\n')[0],
        'show() { echo "$1 $2: $(target_urls "$1" "$2")"; }',
        'mkdir -p "$WS/.monoceros/apps/notes-shop"',
        'touch "$WS/.monoceros/apps/notes-shop/launch.json"',
        launch('web', [null, 3000, 5173]),
        launch('apps/shop', [3000]),
        launch('web/admin', [4200]),
        launch('keycloak', [8080]),
        'echo "no file"; show web 3000',
        'echo "no add-port"',
        info({ hostPort: 8080, ports: [], projects: ['web'], collisions: [] }),
        'show web 3000; show web 5173; show notes-shop 47000',
        'echo "add-port 3000"',
        info({
          hostPort: 80,
          ports: [3000],
          projects: ['web', 'apps/shop'],
          collisions: ['keycloak'],
        }),
        'show web 3000; show web 5173; show apps/shop 3000',
        'show web/admin 4200; show keycloak 8080',
      ].join('\n');
      const r = spawnSync('bash', ['-c', script], { encoding: 'utf8' });
      expect(r.stderr).toBe('');
      expect(r.stdout.split('\n').slice(0, -1)).toEqual([
        'no file',
        'web 3000: http://acme-web.localhost',
        'no add-port',
        'web 3000: http://acme-web.localhost:8080',
        'web 5173: http://acme-web-5173.localhost:8080',
        'notes-shop 47000: http://acme-notes-shop.localhost:8080',
        'add-port 3000',
        'web 3000: http://acme-web.localhost · http://acme-3000.localhost',
        'web 5173: http://acme-web-5173.localhost',
        'apps/shop 3000: http://acme-apps-shop.localhost · http://acme-3000.localhost',
        'web/admin 4200: ',
        'keycloak 8080: ',
      ]);
    } finally {
      rmSync(ws, { recursive: true, force: true });
    }
  });
});

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The sync removes a feature process no feature declares any more. Reconcile
// has to come after it, or it tries to bring that process back first. The
// sync also starts the feature processes, so what was running is read before
// it: a first apply restores nothing.

const calls: string[] = [];
// Whether a started app left its pid file, as `hasWantedApps` reads it.
let wanted = false;

vi.mock('../src/proxy/route-sync.js', () => ({
  syncRoutes: vi.fn(async () => {
    calls.push('sync');
    wanted = true;
    return { started: [], removed: [], routed: false };
  }),
}));
vi.mock('../src/devcontainer/app-control.js', () => ({
  hasWantedApps: vi.fn(async () => wanted),
  runAppCtl: vi.fn(async (_name: string, args: string[]) => {
    calls.push(args.join(' '));
  }),
}));
vi.mock('../src/devcontainer/bridge-daemon.js', () => ({
  spawnBridgeDaemon: vi.fn(),
}));
vi.mock('../src/devcontainer/ssh-attach.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  setupSshAttach: vi.fn(async () => {}),
  recordHostKey: vi.fn(async () => {}),
}));

const { runApply } = await import('../src/apply/index.js');

let home: string;

beforeEach(async () => {
  calls.length = 0;
  home = await mkdtemp(path.join(tmpdir(), 'monoceros-restore-order-'));
  await mkdir(path.join(home, 'container-configs'), { recursive: true });
});

afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

async function apply(): Promise<void> {
  await writeFile(
    path.join(home, 'container-configs', 'acme.yml'),
    'schemaVersion: 1\nruntimeVersion: 1.11.3\nname: acme\n',
  );
  await runApply({
    name: 'acme',
    monocerosHome: home,
    cliVersion: '0.0.0',
    logger: { info: () => {}, success: () => {}, warn: () => {} },
    devcontainerSpawn: async () => 0,
    composeSpawn: async () => 0,
    dockerExec: async () => ({ exitCode: 0, stdout: '', stderr: '' }),
    identitySpawn: async () => ({ value: '', exitCode: 1 }),
    identityPrompt: async () => undefined,
    env: {},
    dockerInfoSpawn: async () => ({ stdout: '[]', exitCode: 0 }),
  });
}

describe('runApply', () => {
  it('syncs the feature processes before it restores the running apps', async () => {
    wanted = true;
    await apply();
    expect(calls).toEqual(['sync', 'reconcile']);
  });

  it('restores nothing on a first apply, though the sync started processes', async () => {
    wanted = false;
    await apply();
    expect(calls).toEqual(['sync']);
  });
});

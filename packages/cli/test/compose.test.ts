import { promises as fs } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  collectOutput,
  composeProjectName,
  failedComposeUpArgs,
  resolveCompose,
  runContainerCycle,
  runDown,
  runLogs,
  runStart,
  runStatus,
  runStop,
  pullServiceImages,
  startDeferredServices,
} from '../src/devcontainer/compose.js';

describe('composeProjectName', () => {
  it('appends _devcontainer to the root basename', () => {
    expect(composeProjectName('/home/u/.monoceros/container/demo')).toBe(
      'demo_devcontainer',
    );
  });

  it('lowercases uppercase container names to match @devcontainers/cli', () => {
    // Without this, `FFC` yields `FFC_devcontainer` while the CLI brings
    // the stack up as `ffc_devcontainer`; docker compose rejects the
    // uppercase `-p` and the deferred-service wave fails.
    expect(composeProjectName('/home/u/.monoceros/container/FFC')).toBe(
      'ffc_devcontainer',
    );
  });
});

describe('resolveCompose', () => {
  let tmp: string;

  beforeEach(async () => {
    tmp = await mkdtemp(path.join(tmpdir(), 'monoceros-compose-resolve-'));
  });

  afterEach(async () => {
    await fs.rm(tmp, { recursive: true, force: true });
  });

  it('throws when the container root has no .devcontainer/', () => {
    expect(() => resolveCompose(tmp)).toThrow(/No \.devcontainer\/ at/);
  });

  it('throws with a guiding message when compose.yaml is missing', async () => {
    const solution = path.join(tmp, 'demo');
    await fs.mkdir(path.join(solution, '.devcontainer'), { recursive: true });
    expect(() => resolveCompose(solution)).toThrow(/No compose\.yaml at/);
  });

  it('returns the compose file path and the project name', async () => {
    const solution = path.join(tmp, 'demo');
    await fs.mkdir(path.join(solution, '.devcontainer'), { recursive: true });
    await fs.writeFile(
      path.join(solution, '.devcontainer', 'compose.yaml'),
      'services: {}\n',
    );
    expect(resolveCompose(solution)).toEqual({
      composeFile: path.join(solution, '.devcontainer', 'compose.yaml'),
      projectName: 'demo_devcontainer',
    });
  });
});

describe('compose actions', () => {
  let tmp: string;
  let solution: string;
  let composeFile: string;
  const projectName = 'demo_devcontainer';

  beforeEach(async () => {
    tmp = await mkdtemp(path.join(tmpdir(), 'monoceros-compose-action-'));
    solution = path.join(tmp, 'demo');
    await fs.mkdir(path.join(solution, '.devcontainer'), { recursive: true });
    composeFile = path.join(solution, '.devcontainer', 'compose.yaml');
    await fs.writeFile(composeFile, 'services: {}\n');
  });

  afterEach(async () => {
    await fs.rm(tmp, { recursive: true, force: true });
  });

  it('runStart delegates to `devcontainer up` with the workspace folder', async () => {
    const calls: { args: string[]; cwd: string }[] = [];
    const exitCode = await runStart({
      root: solution,
      logger: { info: () => {} },
      spawn: async (args, cwd) => {
        calls.push({ args, cwd });
        return 0;
      },
    });
    expect(exitCode).toBe(0);
    expect(calls).toEqual([
      {
        args: [
          'up',
          '--workspace-folder',
          solution,
          '--mount-workspace-git-root=false',
        ],
        cwd: solution,
      },
    ]);
  });

  it('runStart forwards quiet to the spawn options (so a failed `start` is not mute)', async () => {
    let seenOptions: unknown;
    await runStart({
      root: solution,
      quiet: true,
      logger: { info: () => {} },
      spawn: async (_args, _cwd, options) => {
        seenOptions = options;
        return 0;
      },
    });
    expect(seenOptions).toMatchObject({ quiet: true });
  });

  it('runStart adds --build-no-cache when noCache is set', async () => {
    const calls: string[][] = [];
    await runStart({
      root: solution,
      noCache: true,
      logger: { info: () => {} },
      spawn: async (args) => {
        calls.push(args);
        return 0;
      },
    });
    expect(calls[0]).toContain('--build-no-cache');
  });

  it('runStart works without compose.yaml (image-mode) via devcontainer up', async () => {
    const bare = path.join(tmp, 'image-only');
    await fs.mkdir(path.join(bare, '.devcontainer'), { recursive: true });
    const calls: string[][] = [];
    const exitCode = await runStart({
      root: bare,
      logger: { info: () => {} },
      spawn: async (args) => {
        calls.push(args);
        return 0;
      },
    });
    expect(exitCode).toBe(0);
    expect(calls[0]).toEqual([
      'up',
      '--workspace-folder',
      bare,
      '--mount-workspace-git-root=false',
    ]);
  });

  it('runStart still refuses without a .devcontainer/ (not applied)', async () => {
    const missing = path.join(tmp, 'never-applied');
    await fs.mkdir(missing, { recursive: true });
    await expect(
      runStart({
        root: missing,
        logger: { info: () => {} },
        spawn: async () => 0,
      }),
    ).rejects.toThrow(/No \.devcontainer\/ at/);
  });

  it('startDeferredServices brings the named services up -d in the project (ADR 0025)', async () => {
    const calls: { args: string[]; cwd: string }[] = [];
    const exitCode = await startDeferredServices({
      root: solution,
      services: ['keycloak', 'authz'],
      spawn: async (args, cwd) => {
        calls.push({ args, cwd });
        return 0;
      },
    });
    expect(exitCode).toBe(0);
    expect(calls).toEqual([
      {
        args: [
          '-f',
          composeFile,
          '-p',
          projectName,
          '--profile',
          'monoceros-deferred',
          'up',
          '-d',
          '--quiet-pull',
          'keycloak',
          'authz',
        ],
        cwd: solution,
      },
    ]);
  });

  it('pullServiceImages re-pulls the project images, deferred ones included (ADR 0052)', async () => {
    const calls: { args: string[]; cwd: string }[] = [];
    const exitCode = await pullServiceImages({
      root: solution,
      spawn: async (args, cwd) => {
        calls.push({ args, cwd });
        return 0;
      },
    });
    expect(exitCode).toBe(0);
    expect(calls).toEqual([
      {
        args: [
          '-f',
          composeFile,
          '-p',
          projectName,
          '--profile',
          'monoceros-deferred',
          '--progress',
          'json',
          'pull',
          '--ignore-buildable',
          '--ignore-pull-failures',
        ],
        cwd: solution,
      },
    ]);
  });

  it('pullServiceImages pulls only the named services, and nothing for an empty list (ADR 0064)', async () => {
    const calls: string[][] = [];
    const spawn = async (args: string[]) => {
      calls.push(args);
      return 0;
    };
    await pullServiceImages({ root: solution, spawn, services: ['mssql'] });
    await pullServiceImages({ root: solution, spawn, services: [] });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.slice(-2)).toEqual(['--ignore-pull-failures', 'mssql']);
  });

  it('pullServiceImages reports a failing pull instead of throwing', async () => {
    // A rate-limited or offline registry must not fail the upgrade: the
    // caller warns and the container starts from the cached image.
    await expect(
      pullServiceImages({ root: solution, spawn: async () => 1 }),
    ).resolves.toBe(1);
  });

  it('startDeferredServices is a no-op with no deferred services', async () => {
    let called = false;
    const exitCode = await startDeferredServices({
      root: solution,
      services: [],
      spawn: async () => {
        called = true;
        return 0;
      },
    });
    expect(exitCode).toBe(0);
    expect(called).toBe(false);
  });

  it('startDeferredServices propagates the compose exit code', async () => {
    const exitCode = await startDeferredServices({
      root: solution,
      services: ['keycloak'],
      spawn: async () => 7,
    });
    expect(exitCode).toBe(7);
  });

  it('runStop issues `stop` and preserves volumes', async () => {
    const calls: string[][] = [];
    await runStop({
      root: solution,
      spawn: async (args) => {
        calls.push(args);
        return 0;
      },
    });
    expect(calls).toEqual([
      [
        '-f',
        composeFile,
        '-p',
        projectName,
        '--profile',
        'monoceros-deferred',
        'stop',
      ],
    ]);
  });

  it('runStatus issues `ps`', async () => {
    const calls: string[][] = [];
    await runStatus({
      root: solution,
      spawn: async (args) => {
        calls.push(args);
        return 0;
      },
    });
    expect(calls).toEqual([
      [
        '-f',
        composeFile,
        '-p',
        projectName,
        '--profile',
        'monoceros-deferred',
        'ps',
      ],
    ]);
  });

  it('runLogs follows by default', async () => {
    const calls: string[][] = [];
    await runLogs({
      root: solution,
      spawn: async (args) => {
        calls.push(args);
        return 0;
      },
    });
    expect(calls).toEqual([
      [
        '-f',
        composeFile,
        '-p',
        projectName,
        '--profile',
        'monoceros-deferred',
        'logs',
        '-f',
      ],
    ]);
  });

  it('runLogs with follow=false omits -f', async () => {
    const calls: string[][] = [];
    await runLogs({
      root: solution,
      follow: false,
      spawn: async (args) => {
        calls.push(args);
        return 0;
      },
    });
    expect(calls).toEqual([
      [
        '-f',
        composeFile,
        '-p',
        projectName,
        '--profile',
        'monoceros-deferred',
        'logs',
      ],
    ]);
  });

  it('appends --service when filtering stop/status/logs', async () => {
    const calls: string[][] = [];
    await runStop({
      root: solution,
      service: 'postgres',
      spawn: async (args) => {
        calls.push(args);
        return 0;
      },
    });
    await runLogs({
      root: solution,
      service: 'redis',
      follow: false,
      spawn: async (args) => {
        calls.push(args);
        return 0;
      },
    });
    expect(calls).toEqual([
      [
        '-f',
        composeFile,
        '-p',
        projectName,
        '--profile',
        'monoceros-deferred',
        'stop',
        'postgres',
      ],
      [
        '-f',
        composeFile,
        '-p',
        projectName,
        '--profile',
        'monoceros-deferred',
        'logs',
        'redis',
      ],
    ]);
  });

  it('propagates exit codes from docker compose', async () => {
    const exitCode = await runStatus({
      root: solution,
      spawn: async () => 5,
    });
    expect(exitCode).toBe(5);
  });
});

describe('runContainerCycle — bind-source retry (VirtioFS file-sync race)', () => {
  const baseOpts = {
    hasCompose: false as const,
    bindRetryDelayMs: 0,
    logger: { info: () => {} },
    dockerExec: async () => ({ exitCode: 0, stdout: '', stderr: '' }),
  };

  it('retries the up on "bind source path does not exist", then succeeds', async () => {
    let calls = 0;
    const code = await runContainerCycle('/root', {
      ...baseOpts,
      devcontainerSpawn: async (_args, _cwd, options) => {
        calls += 1;
        if (calls === 1) {
          options?.logSink?.write(
            'docker: Error response from daemon: invalid mount config for type "bind": bind source path does not exist: /host_mnt/x\n',
          );
          return 1;
        }
        return 0;
      },
    });
    expect(code).toBe(0);
    expect(calls).toBe(2);
  });

  it('does NOT retry a non-bind failure', async () => {
    let calls = 0;
    const code = await runContainerCycle('/root', {
      ...baseOpts,
      devcontainerSpawn: async (_args, _cwd, options) => {
        calls += 1;
        options?.logSink?.write('some other build error\n');
        return 1;
      },
    });
    expect(code).toBe(1);
    expect(calls).toBe(1);
  });

  it('gives up after the bounded attempts if the bind error persists', async () => {
    let calls = 0;
    const code = await runContainerCycle('/root', {
      ...baseOpts,
      devcontainerSpawn: async (_args, _cwd, options) => {
        calls += 1;
        options?.logSink?.write(
          'bind source path does not exist: /host_mnt/x\n',
        );
        return 1;
      },
    });
    expect(code).toBe(1);
    expect(calls).toBe(3);
  });
});

describe('runContainerCycle — compose cleanup catches the fixed container_name', () => {
  let tmp: string;
  let root: string;

  beforeEach(async () => {
    tmp = await mkdtemp(path.join(tmpdir(), 'monoceros-cleanup-'));
    root = path.join(tmp, 'acme');
    await fs.mkdir(path.join(root, '.devcontainer'), { recursive: true });
    await fs.writeFile(
      path.join(root, '.devcontainer', 'compose.yaml'),
      'services:\n  workspace:\n    container_name: monoceros-acme\n',
    );
  });

  afterEach(async () => {
    await fs.rm(tmp, { recursive: true, force: true });
  });

  it('sweeps a stale container matched only by its fixed name', async () => {
    // Regression for the image-mode → compose-mode switch: the leftover
    // image-mode container carries neither the compose project label nor
    // the `<project>-` prefix, so ONLY the fixed-name filter finds it.
    const filters: string[] = [];
    const removed: string[][] = [];
    let gone = false;
    const exec = async (args: readonly string[]) => {
      if (args[0] === 'ps') {
        const filter = args[args.indexOf('--filter') + 1] ?? '';
        filters.push(filter);
        // After `rm` the re-query must come back empty so the cycle
        // proceeds to the up instead of tripping the "reappeared" guard.
        const hit =
          !gone && filter === 'name=^monoceros-acme$' ? 'deadbeef' : '';
        return { exitCode: 0, stdout: hit, stderr: '' };
      }
      if (args[0] === 'rm') {
        removed.push(args.slice(2) as string[]);
        gone = true;
        return { exitCode: 0, stdout: '', stderr: '' };
      }
      return { exitCode: 0, stdout: '', stderr: '' };
    };

    const code = await runContainerCycle(root, {
      hasCompose: true,
      bindRetryDelayMs: 0,
      logger: { info: () => {} },
      dockerExec: exec,
      devcontainerSpawn: async () => 0,
    });

    expect(code).toBe(0);
    expect(filters).toContain('name=^monoceros-acme$');
    expect(removed).toContainEqual(['deadbeef']);
  });

  it('removes the old service containers when the last service was dropped (#178)', async () => {
    const calls: string[] = [];
    const code = await runContainerCycle(root, {
      hasCompose: false,
      bindRetryDelayMs: 0,
      logger: { info: () => {} },
      dockerExec: async (args) => {
        calls.push(args.join(' '));
        const hit = args.includes(
          'label=com.docker.compose.project=acme_devcontainer',
        );
        return { exitCode: 0, stdout: hit ? 'cafe01\n' : '', stderr: '' };
      },
      devcontainerSpawn: async () => {
        calls.push('devcontainer up');
        return 0;
      },
    });

    expect(code).toBe(0);
    expect(calls).toContain('rm -f cafe01');
    expect(calls).toContain('network rm acme_devcontainer_default');
    expect(calls.indexOf('rm -f cafe01')).toBeLessThan(
      calls.indexOf('devcontainer up'),
    );
    // The data stays: adding the service back finds it again.
    expect(calls.some((c) => c.startsWith('volume'))).toBe(false);
  });
});

describe("runContainerCycle: compose up failure names docker's reason", () => {
  // The devcontainer CLI announces the up, then drops compose's stderr and
  // ends with this result blob. Replayed from a real apply log.
  const devcontainerFailure = [
    '[2026-10-05T16:26:34.057Z] Start: Run: docker compose --project-name acme_devcontainer -f /home/u/my stuff/compose.yaml -f /tmp/build.yml up -d postgres workspace',
    'Error: Command failed: docker compose --project-name acme_devcontainer -f /home/u/my stuff/compose.yaml -f /tmp/build.yml up -d postgres workspace',
    '    at RV (/x/devContainersSpecCLI.js:432:3342)',
    '{"outcome":"error","message":"Command failed: docker compose","description":"An error occurred starting Docker Compose up."}',
    '',
  ].join('\n');
  const conflict =
    'Error response from daemon: Conflict. The container name "/monoceros-acme" is already in use by container "c71e".';

  let tmp: string;
  let root: string;

  beforeEach(async () => {
    tmp = await mkdtemp(path.join(tmpdir(), 'monoceros-upfail-'));
    root = path.join(tmp, 'acme');
    await fs.mkdir(path.join(root, '.devcontainer'), { recursive: true });
    await fs.writeFile(
      path.join(root, '.devcontainer', 'compose.yaml'),
      'services:\n  workspace: {}\n',
    );
  });

  afterEach(async () => {
    await fs.rm(tmp, { recursive: true, force: true });
  });

  it('parses the announced up, keeping a path with a space whole', () => {
    expect(failedComposeUpArgs(devcontainerFailure)).toEqual([
      'compose',
      '--project-name',
      'acme_devcontainer',
      '-f',
      '/home/u/my stuff/compose.yaml',
      '-f',
      '/tmp/build.yml',
      'up',
      '-d',
      'postgres',
      'workspace',
    ]);
  });

  it('ignores any other failure', () => {
    expect(failedComposeUpArgs('some other build error\n')).toBeNull();
  });

  it("re-runs the up and writes docker's stderr to the progress tail", async () => {
    const reruns: string[][] = [];
    let tail = '';
    const code = await runContainerCycle(root, {
      hasCompose: true,
      bindRetryDelayMs: 0,
      logger: { info: () => {} },
      dockerExec: async (args) => {
        if (args[0] === 'compose') {
          reruns.push([...args]);
          return { exitCode: 1, stdout: '', stderr: `${conflict}\n` };
        }
        return { exitCode: 0, stdout: '', stderr: '' };
      },
      devcontainerSpawn: async (_args, _cwd, options) => {
        options?.logSink?.write(devcontainerFailure);
        return 1;
      },
      progressSink: new Writable({
        write(chunk, _enc, cb) {
          tail += chunk.toString();
          cb();
        },
      }),
    });
    expect(code).toBe(1);
    expect(reruns).toHaveLength(1);
    expect(reruns[0]!.slice(-4)).toEqual(['up', '-d', 'postgres', 'workspace']);
    expect(tail).toContain(conflict);
  });
});

describe('image-mode lifecycle (no compose.yaml)', () => {
  let tmp: string;
  let bare: string;

  beforeEach(async () => {
    tmp = await mkdtemp(path.join(tmpdir(), 'monoceros-image-lifecycle-'));
    bare = path.join(tmp, 'sandbox');
    await fs.mkdir(path.join(bare, '.devcontainer'), { recursive: true });
    // deliberately no compose.yaml -> image-mode
  });

  afterEach(async () => {
    await fs.rm(tmp, { recursive: true, force: true });
  });

  it('runStop docker-stops the labeled container', async () => {
    const calls: string[][] = [];
    const code = await runStop({
      root: bare,
      logger: { info: () => {} },
      dockerExec: async (args) => {
        calls.push(args);
        return args[0] === 'ps'
          ? { exitCode: 0, stdout: 'abc123\n', stderr: '' }
          : { exitCode: 0, stdout: '', stderr: '' };
      },
    });
    expect(code).toBe(0);
    expect(calls[0]).toEqual([
      'ps',
      '-q',
      '--filter',
      `label=devcontainer.local_folder=${bare}`,
      '--filter',
      'status=running',
    ]);
    expect(calls[1]).toEqual(['stop', 'abc123']);
  });

  it('runStop is a no-op when nothing is running', async () => {
    const calls: string[][] = [];
    const code = await runStop({
      root: bare,
      logger: { info: () => {} },
      dockerExec: async (args) => {
        calls.push(args);
        return { exitCode: 0, stdout: '', stderr: '' };
      },
    });
    expect(code).toBe(0);
    expect(calls).toHaveLength(1); // only the lookup, no `stop`
  });

  it('runStatus prints docker default table for the labeled container', async () => {
    const calls: string[][] = [];
    const code = await runStatus({
      root: bare,
      logger: { info: () => {} },
      dockerExec: async (args) => {
        calls.push(args);
        return {
          exitCode: 0,
          stdout:
            'CONTAINER ID   IMAGE                    STATUS         NAMES\n' +
            'abc123def456   monoceros-runtime:dev    Up 3 minutes   monoceros-sandbox\n',
          stderr: '',
        };
      },
    });
    expect(code).toBe(0);
    // No --format: docker's default table (with header) is rendered.
    expect(calls[0]).toEqual([
      'ps',
      '-a',
      '--filter',
      `label=devcontainer.local_folder=${bare}`,
    ]);
  });

  it('runStatus reports "does not exist" when only the header is returned', async () => {
    const infos: string[] = [];
    const code = await runStatus({
      root: bare,
      logger: { info: (m) => infos.push(m) },
      dockerExec: async () => ({
        exitCode: 0,
        stdout: 'CONTAINER ID   IMAGE   STATUS   NAMES\n',
        stderr: '',
      }),
    });
    expect(code).toBe(0);
    expect(infos.join('\n')).toMatch(
      /does not exist.*monoceros apply sandbox/s,
    );
  });
});

describe('runDown (stop --down, #114)', () => {
  let tmp: string;
  let root: string;

  beforeEach(async () => {
    tmp = await mkdtemp(path.join(tmpdir(), 'monoceros-down-'));
    root = path.join(tmp, 'acme');
    await fs.mkdir(path.join(root, '.devcontainer'), { recursive: true });
    await fs.writeFile(
      path.join(root, '.devcontainer', 'compose.yaml'),
      'services:\n  workspace:\n    container_name: monoceros-acme\n',
    );
  });

  afterEach(async () => {
    await fs.rm(tmp, { recursive: true, force: true });
  });

  it('removes the containers and the network, and leaves volumes and files alone', async () => {
    const calls: string[][] = [];
    const code = await runDown({
      root,
      logger: { info: () => {} },
      dockerExec: async (args) => {
        calls.push([...args]);
        const filter = args[args.indexOf('--filter') + 1] ?? '';
        const hit =
          args[0] === 'ps' &&
          filter === 'label=com.docker.compose.project=acme_devcontainer';
        return { exitCode: 0, stdout: hit ? 'aaa\nbbb\n' : '', stderr: '' };
      },
    });

    expect(code).toBe(0);
    const filters = calls
      .filter((c) => c[0] === 'ps')
      .map((c) => c[c.indexOf('--filter') + 1]);
    expect(filters).toEqual([
      'label=com.docker.compose.project=acme_devcontainer',
      `label=devcontainer.local_folder=${root}`,
      'name=^acme_devcontainer-',
      'name=^vsc-acme-',
    ]);
    expect(calls).toContainEqual(['rm', '-f', 'aaa', 'bbb']);
    expect(calls).toContainEqual([
      'network',
      'rm',
      'acme_devcontainer_default',
    ]);
    // Volumes hold the service data and the IDE state: never touched.
    expect(calls.some((c) => c[0] === 'volume')).toBe(false);
    await expect(
      fs.access(path.join(root, '.devcontainer', 'compose.yaml')),
    ).resolves.toBeUndefined();
  });

  it("returns docker's exit code and passes on its error when rm fails", async () => {
    const infos: string[] = [];
    const code = await runDown({
      root,
      logger: { info: (m) => infos.push(m) },
      dockerExec: async (args) => {
        if (args[0] === 'ps')
          return { exitCode: 0, stdout: 'aaa\n', stderr: '' };
        if (args[0] === 'rm') {
          return {
            exitCode: 1,
            stdout: '',
            stderr: 'Error response from daemon: permission denied',
          };
        }
        return { exitCode: 0, stdout: '', stderr: '' };
      },
    });
    expect(code).toBe(1);
    expect(infos.join('\n')).toContain('permission denied');
  });
});

describe('collectOutput', () => {
  it('keeps what was written and hands it back trimmed', async () => {
    const out = collectOutput();
    out.sink.write(' Container acme-keycloak-1 Stopping \n');
    out.sink.write(Buffer.from('Error: no such service: nosuch\n'));
    await new Promise<void>((resolve) => out.sink.end(resolve));
    expect(out.text()).toBe(
      'Container acme-keycloak-1 Stopping \nError: no such service: nosuch',
    );
  });
});

import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runPortListing } from '../src/commands/port.js';

/**
 * Build a writable stream that captures everything written to it as a
 * single string. Honors an explicit isTTY toggle so we can exercise
 * both the pipe-friendly and the aligned-column branches without
 * touching process.stdout.
 */
function captureStream(isTty: boolean): {
  stream: NodeJS.WriteStream;
  read: () => string;
} {
  const passthrough = new PassThrough();
  let buffer = '';
  passthrough.on('data', (chunk: Buffer | string) => {
    buffer += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString();
  });
  // PassThrough satisfies the writable parts of WriteStream; only
  // isTTY isn't there. Cast through a small intersection rather than
  // any so the misuse is contained.
  const stream = passthrough as unknown as NodeJS.WriteStream & {
    isTTY: boolean;
  };
  stream.isTTY = isTty;
  return { stream, read: () => buffer };
}

describe('runPortListing', () => {
  let home: string;
  beforeEach(async () => {
    home = await mkdtemp(path.join(tmpdir(), 'monoceros-port-'));
    await mkdir(path.join(home, 'container-configs'), { recursive: true });
  });
  afterEach(async () => {
    await rm(home, { recursive: true, force: true });
  });

  it('prints a default row plus a per-port row in the non-TTY branch', async () => {
    await writeFile(
      path.join(home, 'container-configs', 'demo.yml'),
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
    const { stream, read } = captureStream(false);
    const exit = await runPortListing({
      name: 'demo',
      monocerosHome: home,
      out: stream,
    });
    expect(exit).toBe(0);
    // Split on newlines instead of trim+split so a trailing empty
    // tag column on the last line doesn't get stripped along with
    // the trailing newline.
    const lines = read().split('\n').slice(0, -1);
    expect(lines).toEqual([
      '3000\thttp://demo.localhost\tdefault',
      '3000\thttp://demo-3000.localhost\t',
      '5173\thttp://demo-5173.localhost\t',
    ]);
  });

  it('appends the host-port suffix when MONOCEROS_HOST_PORT != 80', async () => {
    await writeFile(
      path.join(home, 'container-configs', 'demo.yml'),
      [
        'schemaVersion: 1',
        'name: demo',
        'routing:',
        '  ports:',
        '    - 3000',
        '',
      ].join('\n'),
    );
    await writeFile(
      path.join(home, 'monoceros-config.env'),
      'MONOCEROS_HOST_PORT=8080\n',
    );
    const { stream, read } = captureStream(false);
    await runPortListing({ name: 'demo', monocerosHome: home, out: stream });
    expect(read()).toContain('http://demo.localhost:8080');
    expect(read()).toContain('http://demo-3000.localhost:8080');
  });

  async function launch(configDir: string, ports: number[]) {
    const dir = path.join(home, 'container', 'demo', configDir);
    await mkdir(dir, { recursive: true });
    await writeFile(
      path.join(dir, 'launch.json'),
      JSON.stringify({
        targets: ports.map((port) => ({
          name: `t${port}`,
          command: 'npm run dev',
          port,
        })),
      }),
    );
  }

  it('lists what projects, services and feature processes get on their own', async () => {
    await writeFile(
      path.join(home, 'container-configs', 'demo.yml'),
      [
        'schemaVersion: 1',
        'name: demo',
        'services:',
        '  - name: keycloak',
        '    image: quay.io/keycloak/keycloak:26',
        '    httpPort: 8080',
        '  - name: postgres',
        '    image: postgres:18',
        '',
      ].join('\n'),
    );
    await launch('projects/shop/.monoceros', [5173, 8000]);
    await launch('.monoceros/apps/viewer', [47000]);
    const hints: string[] = [];
    const { stream, read } = captureStream(false);
    await runPortListing({
      name: 'demo',
      monocerosHome: home,
      out: stream,
      info: (m) => hints.push(m),
    });
    expect(read().split('\n').slice(0, -1)).toEqual([
      '5173\thttp://demo-shop.localhost\tshop',
      '8000\thttp://demo-shop-8000.localhost\tshop',
      '8080\thttp://demo-keycloak.localhost\tkeycloak',
      '47000\thttp://demo-viewer.localhost\tviewer',
    ]);
    expect(hints).toEqual([]);
  });

  it('keeps the yml ports first and adds the projects after them', async () => {
    await writeFile(
      path.join(home, 'container-configs', 'demo.yml'),
      'schemaVersion: 1\nname: demo\nrouting:\n  ports:\n    - 5173\n',
    );
    await launch('projects/shop/.monoceros', [5173]);
    const { stream, read } = captureStream(false);
    await runPortListing({ name: 'demo', monocerosHome: home, out: stream });
    expect(read().split('\n').slice(0, -1)).toEqual([
      '5173\thttp://demo.localhost\tdefault',
      '5173\thttp://demo-5173.localhost\t',
      '5173\thttp://demo-shop.localhost\tshop',
    ]);
  });

  it('names a project whose address is taken instead of listing it', async () => {
    for (const name of ['demo', 'demo-shop']) {
      await writeFile(
        path.join(home, 'container-configs', `${name}.yml`),
        `schemaVersion: 1\nname: ${name}\n`,
      );
    }
    await launch('projects/shop/.monoceros', [5173]);
    const warnings: string[] = [];
    const hints: string[] = [];
    const { stream, read } = captureStream(false);
    await runPortListing({
      name: 'demo',
      monocerosHome: home,
      out: stream,
      info: (m) => hints.push(m),
      warn: (m) => warnings.push(m),
    });
    expect(read()).toBe('');
    expect(warnings).toEqual([
      expect.stringMatching(/projects\/shop of demo gets no address/),
    ]);
    expect(hints).toEqual([]);
  });

  it('says how to get an address when there is none', async () => {
    await writeFile(
      path.join(home, 'container-configs', 'demo.yml'),
      'schemaVersion: 1\nname: demo\n',
    );
    const hints: string[] = [];
    const { stream, read } = captureStream(false);
    const exit = await runPortListing({
      name: 'demo',
      monocerosHome: home,
      out: stream,
      info: (m) => hints.push(m),
    });
    expect(exit).toBe(0);
    expect(read()).toBe('');
    expect(hints[0]).toMatch(/Nothing in demo has an address yet/);
    expect(hints[0]).toMatch(/launch\.json/);
    expect(hints[0]).toMatch(/monoceros add-port demo <port>/);
  });

  it('renders the TTY-aligned table when isTTY is true', async () => {
    await writeFile(
      path.join(home, 'container-configs', 'demo.yml'),
      [
        'schemaVersion: 1',
        'name: demo',
        'routing:',
        '  ports:',
        '    - 3000',
        '',
      ].join('\n'),
    );
    const { stream, read } = captureStream(true);
    await runPortListing({ name: 'demo', monocerosHome: home, out: stream });
    // ANSI colours are present in TTY mode; we don't assert on the
    // escape sequences (palette could be tuned), only on the
    // human-friendly arrow and parenthetical-default tag.
    expect(read()).toMatch(/3000.+→.+http:\/\/demo\.localhost/);
    expect(read()).toContain('(default)');
  });
});

import { execFile } from 'node:child_process';
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadDescriptorCatalogSync } from '../src/catalog/load-sync.js';
import { buildPostCreateScript } from '../src/create/scaffold.js';

/**
 * The kept tools (ADR 0080), run as the shell they are. Each `apply()` is a
 * new container: the tool is back at the image's version, the workspace is
 * the same. What must never happen again is a failed update that puts the
 * builder back on the version from the image although a newer one ran before.
 */

const FEATURES = fileURLToPath(
  new URL('../../../components/features', import.meta.url),
);
const ref = (name: string) =>
  `ghcr.io/getmonoceros/monoceros-features/${name}:1`;

let dir: string;
let binDir: string;
let shareDir: string;
let keptDir: string;
let script: string;
let pkgDir: string;

async function executable(file: string, body: string): Promise<void> {
  await writeFile(file, `#!/usr/bin/env bash\n${body}\n`);
  await chmod(file, 0o755);
}

/** The Workbook as npm installs it: a package directory and a link into it. */
async function installPackage(version: string): Promise<void> {
  await rm(pkgDir, { recursive: true, force: true });
  await mkdir(path.join(pkgDir, 'bin'), { recursive: true });
  await writeFile(
    path.join(pkgDir, 'package.json'),
    JSON.stringify({ name: '@getmonoceros/workbook', version }, null, 2),
  );
  await writeFile(path.join(pkgDir, `only-in-${version}`), '');
  await executable(path.join(pkgDir, 'bin', 'cli'), 'exit 0');
  const link = path.join(binDir, 'monoceros-workbook');
  await rm(link, { force: true });
  await symlink('../lib/node_modules/@getmonoceros/workbook/bin/cli', link);
}

const installBinary = (version: string) =>
  executable(path.join(binDir, 'gh'), `echo "gh version ${version}"`);

const packageVersion = async () =>
  JSON.parse(await readFile(path.join(pkgDir, 'package.json'), 'utf8')).version;

const kept = async () =>
  existsSync(keptDir)
    ? (await readdir(keptDir)).map((f) => f.split('_').slice(0, 2).join(' '))
    : [];

/** One hook run. `update` is the version it installs, none when it fails. */
async function apply(
  hook: 'workbook' | 'github-cli',
  image: string,
  update?: string,
): Promise<string> {
  await rm(path.join(shareDir, 'refresh.d'), { recursive: true, force: true });
  await mkdir(path.join(shareDir, 'refresh.d'), { recursive: true });
  const file = path.join(shareDir, 'refresh.d', `${hook}.sh`);
  if (hook === 'workbook') {
    await installPackage(image);
    await executable(
      file,
      update
        ? `sed -i.bak 's/"version": "[^"]*"/"version": "${update}"/' ${pkgDir}/package.json`
        : 'exit 0',
    );
  } else {
    await installBinary(image);
    await executable(
      file,
      update
        ? `printf '#!/bin/sh\\necho gh version ${update}\\n' > ${binDir}/gh`
        : 'exit 0',
    );
  }
  return new Promise((resolve, reject) => {
    execFile(
      'bash',
      [script],
      {
        cwd: dir,
        env: { PATH: [binDir, '/usr/bin', '/bin'].join(':'), HOME: dir },
      },
      (err, stdout, stderr) =>
        err ? reject(new Error(`${err.message}\n${stderr}`)) : resolve(stderr),
    );
  });
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'monoceros-kept-'));
  binDir = path.join(dir, 'bin');
  shareDir = path.join(dir, 'share');
  pkgDir = path.join(dir, 'lib/node_modules/@getmonoceros/workbook');
  const workspace = path.join(dir, 'workspace');
  keptDir = path.join(workspace, '.monoceros', 'kept-tools');
  for (const d of [binDir, shareDir, workspace]) {
    await mkdir(d, { recursive: true });
  }
  await executable(path.join(binDir, 'git'), 'exit 0');
  await executable(path.join(binDir, 'pnpm'), 'exit 0');
  await executable(path.join(binDir, 'sudo'), 'exec "$@"');
  script = path.join(dir, 'post-create.sh');
  await writeFile(
    script,
    buildPostCreateScript({
      name: 'demo',
      languages: [],
      services: [],
      features: { [ref('workbook')]: {}, [ref('github-cli')]: {} },
    })
      .replaceAll('/usr/local/share/monoceros', shareDir)
      .replaceAll('/workspaces/demo', workspace),
  );
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('kept tools', () => {
  it('leaves the last version, not the one from the image, when an update fails', async () => {
    await apply('workbook', '0.21.5', '0.21.10');
    expect(await kept()).toEqual(['monoceros-workbook 0.21.10']);

    await apply('workbook', '0.21.4');
    expect(await packageVersion()).toBe('0.21.10');
    // the package is replaced, not merged with the one from the image
    expect(existsSync(path.join(pkgDir, 'only-in-0.21.4'))).toBe(false);
    expect(await kept()).toEqual(['monoceros-workbook 0.21.10']);
  });

  it('does the same for a tool that is a single file', async () => {
    await apply('github-cli', '2.80.0', '2.81.0');
    await apply('github-cli', '2.80.0');
    expect(await readFile(path.join(binDir, 'gh'), 'utf8')).toContain('2.81.0');
  });

  it('holds one copy per tool, the newest', async () => {
    await apply('workbook', '0.21.5', '0.21.6');
    await apply('workbook', '0.21.5', '0.21.7');
    expect(await kept()).toEqual(['monoceros-workbook 0.21.7']);
  });

  it('steps back once the image is as new, so upgrade keeps moving the tool', async () => {
    await apply('workbook', '0.21.5', '0.21.7');
    await apply('workbook', '0.22.0');
    expect(await packageVersion()).toBe('0.22.0');
    expect(await kept()).toEqual([]);
  });

  it('keeps nothing when the image is current', async () => {
    await apply('workbook', '0.21.7');
    expect(await kept()).toEqual([]);
  });

  it('never replaces a working tool by a damaged copy', async () => {
    await apply('workbook', '0.21.5', '0.21.7');
    const [file] = await readdir(keptDir);
    await writeFile(path.join(keptDir, file!), 'not an archive');

    const stderr = await apply('workbook', '0.21.5');
    expect(await packageVersion()).toBe('0.21.5');
    expect(await kept()).toEqual([]);
    expect(stderr).toContain(
      'the kept copy of monoceros-workbook 0.21.7 is damaged',
    );
  });

  it('ignores a copy from another processor', async () => {
    await apply('workbook', '0.21.5', '0.21.7');
    await executable(path.join(binDir, 'uname'), 'echo other');
    await apply('workbook', '0.21.5');
    expect(await packageVersion()).toBe('0.21.5');
  });

  it('leaves a local build alone', async () => {
    await apply('workbook', '0.21.5', '0.21.7');
    await mkdir(path.join(shareDir, 'workbook'), { recursive: true });
    await writeFile(path.join(shareDir, 'workbook', 'source'), 'local x.tgz\n');
    await apply('workbook', '0.21.5');
    expect(await packageVersion()).toBe('0.21.5');
  });
});

describe('the `refreshes` field', () => {
  it('names every refresh hook a feature writes', async () => {
    const catalog = loadDescriptorCatalogSync();
    for (const id of await readdir(FEATURES)) {
      const file = path.join(FEATURES, id, 'install.sh');
      if (!existsSync(file)) continue;
      const hooks = [
        ...(await readFile(file, 'utf8')).matchAll(
          /cat >"\$\{(?:REFRESH_DIR|SHARE)\}\/(?:refresh\.d\/)?([a-z-]+)\.sh" <<'HOOK'/g,
        ),
      ].map((m) => m[1]);
      // Copilot updates itself into ~/.cache/copilot, which persists.
      if (id === 'copilot') continue;
      expect(
        Object.keys(catalog.get(id)?.descriptor.feature?.refreshes ?? {}),
        id,
      ).toEqual(hooks.filter((h) => h !== undefined));
    }
  });
});

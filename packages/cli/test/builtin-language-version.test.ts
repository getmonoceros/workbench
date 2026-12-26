import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { unmetFeatureRequirements } from '../src/apply/feature-requires.js';
import {
  builtinLanguageVersion,
  compareRuntimeVersions,
  DEFAULT_RUNTIME_VERSION,
  LANGUAGE_CATALOG,
} from '../src/create/catalog.js';
import { resolveFeatures } from '../src/create/scaffold.js';

// The catalog ships with the CLI, the image is pinned per workbench
// (ADR 0077): what is built in depends on the runtime the workbench pins.

const OLD = '1.12.0';
const NEW = '1.13.0';

/** The Node version `apply` would install as a feature, `null` for none. */
function installedNode(spec: string, runtimeVersion: string): unknown {
  const node = resolveFeatures({
    name: 'acme',
    languages: [spec],
    services: [],
    runtimeVersion,
  }).find((f) => f.devcontainerKey.includes('/features/node:'));
  return node ? node.options.version : null;
}

beforeEach(() => vi.stubEnv('MONOCEROS_BASE_IMAGE_OVERRIDE', ''));
afterEach(() => vi.unstubAllEnvs());

describe('the Node a pinned runtime ships', () => {
  it.each([
    ['node', OLD, null],
    ['node:22', OLD, null],
    ['node:26', OLD, '26'],
    ['node:24', OLD, '24'],
    ['node', NEW, null],
    ['node:26', NEW, null],
    ['node:22', NEW, '22'],
    ['node:26.1.0', NEW, '26.1.0'],
    ['node:22', '1.0.0', null],
    ['node:26', '2.0.0', null],
  ])('%s on runtime %s installs %s', (spec, runtime, installed) => {
    expect(installedNode(spec, runtime)).toBe(installed);
  });

  it('takes the newest runtime when an override image replaces the pinned one', () => {
    vi.stubEnv('MONOCEROS_BASE_IMAGE_OVERRIDE', 'monoceros-runtime:dev');
    expect(installedNode('node:26', OLD)).toBe(null);
    expect(installedNode('node:22', OLD)).toBe('22');
  });

  it('knows nothing about a language no runtime ships', () => {
    expect(builtinLanguageVersion('java', NEW)).toBeUndefined();
  });

  it('is what a feature requirement is checked against', () => {
    const unmet = (runtimeVersion: string, runtimeOverride?: string) =>
      unmetFeatureRequirements({
        name: 'acme',
        features: ['ghcr.io/getmonoceros/monoceros-features/notes:1'],
        languages: ['node'],
        runtimeVersion,
        ...(runtimeOverride ? { runtimeOverride } : {}),
        requiresOf: () => ({ languages: { node: '>=24' } }),
      });
    expect(unmet(OLD)).toEqual([
      expect.stringMatching(/needs node >=24, .* has node:22\./),
    ]);
    expect(unmet(NEW)).toEqual([]);
    expect(unmet(OLD, 'monoceros-runtime:dev')).toEqual([]);
  });
});

describe('the runtime image and the catalog agree on Node', () => {
  const dockerfile = readFileSync(
    fileURLToPath(
      new URL('../../../images/runtime/Dockerfile', import.meta.url),
    ),
    'utf8',
  );
  const baseMajor = /^FROM \S*typescript-node:(\d+)-/m.exec(dockerfile)?.[1];
  const newest = Object.keys(LANGUAGE_CATALOG.node!.builtinVersions!)
    .sort(compareRuntimeVersions)
    .at(-1)!;

  it('the newest entry and the default are the major the image is built on', () => {
    expect(baseMajor).toBeDefined();
    expect(LANGUAGE_CATALOG.node!.builtinVersions![newest]).toBe(baseMajor);
    expect(LANGUAGE_CATALOG.node!.defaultVersion).toBe(baseMajor);
  });

  it('the image is not released below the version the catalog names', () => {
    // 1.12.0 is published with Node 22. The next image carries Node 26, so its
    // version has to be the one `builtinVersions` announces, or a later one.
    if (DEFAULT_RUNTIME_VERSION === '1.12.0') return;
    expect(
      compareRuntimeVersions(DEFAULT_RUNTIME_VERSION, newest),
    ).toBeGreaterThanOrEqual(0);
  });
});

import { describe, expect, it } from 'vitest';
import { diffConfigs } from '../src/sync/diff.js';
import { validateConfig } from '../src/config/schema.js';
import type { SolutionConfig } from '../src/config/schema.js';

/** Validate a partial yml-shaped object into a full config (fills defaults). */
function cfg(obj: Record<string, unknown>): SolutionConfig {
  return validateConfig({ schemaVersion: 1, name: 'acme', ...obj });
}

describe('diffConfigs', () => {
  it('adds a component the template has and the yml lacks', () => {
    const mine = cfg({ features: [{ ref: 'ghcr.io/x/node:1' }] });
    const theirs = cfg({
      features: [{ ref: 'ghcr.io/x/node:1' }, { ref: 'ghcr.io/x/claude:1' }],
    });
    const diff = diffConfigs(mine, theirs);
    expect(diff.conflicts).toEqual([]);
    expect(diff.additions).toHaveLength(1);
    expect(diff.additions[0]).toMatchObject({
      kind: 'feature',
      path: ['features'],
      value: { ref: 'ghcr.io/x/claude:1' },
    });
  });

  it('does nothing when a component is present and identical', () => {
    const mine = cfg({ features: [{ ref: 'ghcr.io/x/node:1' }] });
    const theirs = cfg({ features: [{ ref: 'ghcr.io/x/node:1' }] });
    const diff = diffConfigs(mine, theirs);
    expect(diff.additions).toEqual([]);
    expect(diff.conflicts).toEqual([]);
  });

  it('reports a conflict on a single option that differs', () => {
    const mine = cfg({
      features: [{ ref: 'ghcr.io/x/claude:1', options: { mode: 'confirm' } }],
    });
    const theirs = cfg({
      features: [{ ref: 'ghcr.io/x/claude:1', options: { mode: 'auto' } }],
    });
    const diff = diffConfigs(mine, theirs);
    expect(diff.additions).toEqual([]);
    // The path keeps the array index (for the AST write); the label is readable.
    expect(diff.conflicts).toEqual([
      {
        path: ['features', 0, 'options', 'mode'],
        label: 'features.claude.options.mode',
        mine: 'confirm',
        theirs: 'auto',
      },
    ]);
  });

  it('labels a feature conflict by its short ref name, not its index', () => {
    const mine = cfg({
      features: [
        { ref: 'ghcr.io/x/node:1' },
        {
          ref: 'ghcr.io/getmonoceros/monoceros-features/claude-code:1',
          options: { permissionMode: 'auto' },
        },
      ],
    });
    const theirs = cfg({
      features: [
        {
          ref: 'ghcr.io/getmonoceros/monoceros-features/claude-code:1',
          options: { permissionMode: 'confirm' },
        },
      ],
    });
    const diff = diffConfigs(mine, theirs);
    expect(diff.conflicts).toHaveLength(1);
    expect(diff.conflicts[0]!.label).toBe(
      'features.claude-code.options.permissionMode',
    );
    // The path still points at the real index so the write lands on entry 1.
    expect(diff.conflicts[0]!.path).toEqual([
      'features',
      1,
      'options',
      'permissionMode',
    ]);
  });

  it('leaves a local-only component untouched (no removal)', () => {
    const mine = cfg({
      features: [{ ref: 'ghcr.io/x/node:1' }, { ref: 'ghcr.io/x/mine:1' }],
    });
    const theirs = cfg({ features: [{ ref: 'ghcr.io/x/node:1' }] });
    const diff = diffConfigs(mine, theirs);
    expect(diff.additions).toEqual([]);
    expect(diff.conflicts).toEqual([]);
  });

  it('merges service env per key: adds the new, conflicts the changed, keeps the rest', () => {
    const mine = cfg({
      services: [
        {
          name: 'postgres',
          image: 'postgres:16',
          env: { POSTGRES_DB: 'mine', POSTGRES_USER: 'me' },
        },
      ],
    });
    const theirs = cfg({
      services: [
        {
          name: 'postgres',
          image: 'postgres:16',
          env: { POSTGRES_DB: 'pod', POSTGRES_PASSWORD: 'secret' },
        },
      ],
    });
    const diff = diffConfigs(mine, theirs);
    // POSTGRES_PASSWORD is new -> addition; POSTGRES_DB differs -> conflict;
    // POSTGRES_USER is local-only -> untouched.
    expect(diff.additions).toEqual([
      {
        path: ['services', 0, 'env', 'POSTGRES_PASSWORD'],
        label: 'services.postgres.env.POSTGRES_PASSWORD',
        value: 'secret',
        kind: 'attr',
      },
    ]);
    expect(diff.conflicts).toEqual([
      {
        path: ['services', 0, 'env', 'POSTGRES_DB'],
        label: 'services.postgres.env.POSTGRES_DB',
        mine: 'mine',
        theirs: 'pod',
      },
    ]);
  });

  it('unions apt packages and ports', () => {
    const mine = cfg({ aptPackages: ['jq'], routing: { ports: [3000] } });
    const theirs = cfg({
      aptPackages: ['jq', 'ripgrep'],
      routing: { ports: [3000, 5173] },
    });
    const diff = diffConfigs(mine, theirs);
    expect(diff.conflicts).toEqual([]);
    expect(diff.additions).toEqual([
      {
        path: ['aptPackages'],
        label: 'aptPackages: ripgrep',
        value: 'ripgrep',
        kind: 'aptPackage',
      },
      {
        path: ['routing', 'ports'],
        label: 'routing.ports: 5173',
        value: 5173,
        kind: 'port',
      },
    ]);
  });

  it('knows a repo with and without .git, and in the folder the builder chose', () => {
    const theirs = cfg({ repos: [{ url: 'https://github.com/acme/shop' }] });
    for (const mine of [
      { url: 'https://github.com/acme/shop.git' },
      { url: 'https://github.com/acme/shop', path: 'shop' },
      { url: 'https://github.com/acme/shop.git', path: 'apps/shop' },
    ]) {
      const diff = diffConfigs(cfg({ repos: [mine] }), theirs);
      expect(diff).toEqual({ additions: [], conflicts: [] });
    }
  });

  it('keeps two repos without a path apart', () => {
    const diff = diffConfigs(
      cfg({ repos: [{ url: 'https://github.com/acme/api.git' }] }),
      cfg({ repos: [{ url: 'https://github.com/acme/shop.git' }] }),
    );
    expect(diff.conflicts).toEqual([]);
    expect(diff.additions).toMatchObject([
      { kind: 'repo', label: 'repos: shop' },
    ]);
  });

  it('asks when another repo already sits in the folder', () => {
    const diff = diffConfigs(
      cfg({ repos: [{ url: 'https://github.com/other/shop.git' }] }),
      cfg({ repos: [{ url: 'https://github.com/acme/shop.git' }] }),
    );
    expect(diff.additions).toEqual([]);
    expect(diff.conflicts).toMatchObject([{ label: 'repos.shop.url' }]);
  });
});

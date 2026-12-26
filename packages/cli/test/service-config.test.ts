import { describe, expect, it } from 'vitest';
import {
  resolveService,
  expandCuratedService,
  curatedServiceEnvDefaults,
  deriveServiceName,
  isCuratedService,
  serviceConnectionEnv,
  serviceClientAptPackages,
  serviceClientNpmPackages,
  serviceDefersStart,
  curatedServiceExampleVolumes,
  curatedServiceExampleEnv,
  serviceArchitectureWarning,
} from '../src/create/catalog.js';
import { curatedScaffoldComment } from '../src/init/service-doc.js';
import {
  buildComposeYaml,
  serviceVolumeHostDirs,
} from '../src/create/scaffold.js';
import {
  parseEnvFile,
  interpolate,
  interpolateServices,
  interpolateFeatureOptions,
  hasVarPlaceholder,
  resolveGitUserFields,
  mergeEnvLayers,
} from '../src/config/env-file.js';
import { validateConfig } from '../src/config/schema.js';
import { solutionConfigToCreateOptions } from '../src/config/transform.js';
import type { CreateOptions, ResolvedService } from '../src/create/types.js';

const base: Omit<CreateOptions, 'services'> = {
  name: 'logoscraper',
  languages: [],
};

describe('expandCuratedService / isCuratedService', () => {
  it('expands a curated name to the full catalog object with ${VAR} env placeholders', () => {
    expect(isCuratedService('postgres')).toBe(true);
    expect(expandCuratedService('postgres')).toEqual({
      name: 'postgres',
      ref: 'postgres@1',
      image: 'postgres:18',
      port: 5432,
      env: {
        POSTGRES_USER: '${POSTGRES_USER}',
        POSTGRES_PASSWORD: '${POSTGRES_PASSWORD}',
        POSTGRES_DB: '${POSTGRES_DB}',
      },
      volumes: ['data:/var/lib/postgresql'],
      healthcheck: {
        test: [
          'CMD',
          'pg_isready',
          '-U',
          '${POSTGRES_USER}',
          '-d',
          '${POSTGRES_DB}',
        ],
        interval: '10s',
        timeout: '5s',
        retries: 5,
      },
      connectionEnv: {
        URL: 'postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@${host}:${port}/${POSTGRES_DB}',
        HOST: '${host}',
        PORT: '${port}',
        USER: '${POSTGRES_USER}',
        PASSWORD: '${POSTGRES_PASSWORD}',
        DB: '${POSTGRES_DB}',
      },
      // No `restart:` default (issue #19) - services match the workspace's
      // no-restart-policy so the whole group stays down after a Docker restart.
    });
  });

  it('expands keycloak with a command + admin env, no volumes/healthcheck (ADR 0025)', () => {
    expect(serviceDefersStart({ name: 'keycloak' })).toBe(true);
    const svc = expandCuratedService('keycloak');
    // The repository, not the tag: pinning the exact tag here only makes
    // this test fail on every catalog version bump, and the tag is not
    // what this test is about.
    expect(svc.image.split(':')[0]).toBe('quay.io/keycloak/keycloak');
    expect(svc.command).toBe(
      'start-dev --import-realm --proxy-headers=xforwarded',
    );
    expect(svc.env).toEqual({
      KC_BOOTSTRAP_ADMIN_USERNAME: '${KC_BOOTSTRAP_ADMIN_USERNAME}',
      KC_BOOTSTRAP_ADMIN_PASSWORD: '${KC_BOOTSTRAP_ADMIN_PASSWORD}',
    });
    expect(svc.connectionEnv?.URL).toBe('http://${host}:${port}');
    expect(svc.connectionEnv?.USER).toBe('${KC_BOOTSTRAP_ADMIN_USERNAME}');
    // No persistent data dir (ephemeral H2) and no healthcheck.
    expect(svc.volumes).toBeUndefined();
    expect(svc.healthcheck).toBeUndefined();
    // `deferStart` is hidden — resolved by catalog lookup, never baked
    // into the yml service object.
    expect('deferStart' in svc).toBe(false);
    // Example bind-mounts are likewise NOT active volumes — they render as
    // a commented scaffold, so the expanded object has no `volumes`.
    expect('exampleVolumes' in svc).toBe(false);
  });

  it('exposes keycloak example volumes as a commented scaffold, not active (ADR 0025)', () => {
    const ex = curatedServiceExampleVolumes('keycloak');
    expect(ex).toEqual([
      'projects/<app>/keycloak/realm.json:/opt/keycloak/data/import/<realm>-realm.json:ro',
      'projects/<app>/keycloak/users.json:/opt/keycloak/data/import/<realm>-users-0.json:ro',
      'projects/<app>/keycloak/theme:/opt/keycloak/themes/<app>',
    ]);
    // ordinary services ship none
    expect(curatedServiceExampleVolumes('postgres')).toEqual([]);
    // the comment block comments the `volumes:` key itself (an active
    // empty volumes: would parse to null and apply would reject it)
    const comment = curatedScaffoldComment(ex);
    expect(comment).toMatch(/^ volumes:/);
    expect(comment).toContain(
      '   - projects/<app>/keycloak/realm.json:/opt/keycloak/data/import/<realm>-realm.json:ro',
    );
    // keycloak's env keys are fixed and therefore ACTIVE options, not a
    // scaffold - nothing commented follows the volumes.
    expect(curatedServiceExampleEnv('keycloak')).toEqual({});
    expect(comment).not.toContain(' env:');
    expect(curatedScaffoldComment([])).toBeUndefined();
  });

  it('offers caddy env keys as a commented scaffold, because only the Caddyfile names them', () => {
    // Not `options:`: a Caddyfile substitutes whatever `{$VAR}` its author
    // wrote, so the catalog cannot enumerate the keys the way it does
    // keycloak's fixed admin ones. The names match `deploy.compose`, so one
    // Caddyfile serves the workbench and the pipeline.
    expect(curatedServiceExampleEnv('caddy')).toEqual({
      CADDY_SITE_PORT: '${CADDY_SITE_PORT}',
      APP_HOST: '${APP_HOST}',
      APP_PORT: '${APP_PORT}',
    });
    // Commented, and the `env:` key with it: an active but empty `env:`
    // parses to null and apply rejects it.
    const comment = curatedScaffoldComment(
      curatedServiceExampleVolumes('caddy'),
      curatedServiceExampleEnv('caddy'),
    );
    expect(comment).toMatch(/^ volumes:/);
    expect(comment).toContain(' env:');
    expect(comment).toContain('   CADDY_SITE_PORT: ${CADDY_SITE_PORT}');
    // Never active: the expanded service object carries neither.
    const svc = expandCuratedService('caddy');
    expect('env' in svc).toBe(false);
    expect('exampleEnv' in svc).toBe(false);
    // ordinary services ship none
    expect(curatedServiceExampleEnv('postgres')).toEqual({});
  });

  it('expands caddy for a repo-mounted Caddyfile, watched and deferred', () => {
    const svc = expandCuratedService('caddy');
    expect(svc.image).toBe('caddy:2');
    // 81: not 80, which monoceros-proxy owns on the host, and not 8080, which
    // app servers take - a Caddy on either would collide and need a remap on
    // every share. Both numbers move together and have to match the site
    // address in the builder's Caddyfile.
    expect(svc.port).toBe(81);
    expect(svc.httpPort).toBe(81);
    // a backing store never leaves the container
    expect(expandCuratedService('postgres').httpPort).toBeUndefined();
    // the web UI, not the machine port, wherever they differ
    expect(expandCuratedService('mailpit').httpPort).toBe(8025);
    expect(expandCuratedService('rustfs').httpPort).toBe(9001);
    // `--watch` is the whole reason for an explicit command: an edited
    // Caddyfile takes effect on save. Drop it and every config change needs a
    // service restart, silently.
    expect(svc.command).toBe(
      'caddy run --config /etc/caddy/Caddyfile --adapter caddyfile --watch',
    );
    // The Caddyfile is mounted out of the cloned repo, so this has to start in
    // the second wave (ADR 0025) - at the parallel start docker would create a
    // DIRECTORY at the missing mount source and Caddy would find a directory
    // where it wants its config.
    expect(serviceDefersStart({ name: 'caddy' })).toBe(true);
    // No healthcheck on purpose: nothing gates on this service, and a probe on
    // `/` reports the upstream - it would mark Caddy unhealthy whenever the dev
    // server behind it is simply not running.
    expect(svc.healthcheck).toBeUndefined();
    // Connection env like every other service. The traffic does run the other
    // way (Caddy calls the app), so the workspace rarely needs these - but the
    // briefing promises one set per service, and a neighbouring service that
    // wants out through the proxy needs the in-network address.
    expect(svc.connectionEnv).toEqual({
      URL: 'http://${host}:${port}',
      HOST: '${host}',
      PORT: '${port}',
    });
    // The DIRECTORY, not the Caddyfile: docker caches a single-file bind mount
    // by inode, so an editor that saves by replacing the file would leave the
    // container on the old content and `--watch` would never fire.
    expect(curatedServiceExampleVolumes('caddy')).toEqual([
      'projects/<app>/caddy:/etc/caddy:ro',
    ]);
  });

  it('exposes literal env dev-defaults for .env seeding', () => {
    expect(curatedServiceEnvDefaults('postgres')).toEqual({
      POSTGRES_USER: 'monoceros',
      POSTGRES_PASSWORD: 'monoceros',
      POSTGRES_DB: 'monoceros',
    });
    // redis has no env → nothing to seed
    expect(curatedServiceEnvDefaults('redis')).toEqual({});
    // non-curated → nothing to seed
    expect(curatedServiceEnvDefaults('rustfs/rustfs:latest')).toEqual({});
  });

  it('reports non-catalog names as not curated and refuses to expand them', () => {
    expect(isCuratedService('rustfs/rustfs:latest')).toBe(false);
    expect(() => expandCuratedService('rustfs/rustfs:latest')).toThrow(
      /Unknown service/,
    );
  });
});

describe('the workspace env', () => {
  it('names the workspace host, so a config file need not hardcode it', () => {
    const yaml = buildComposeYaml({
      ...base,
      services: [resolveService({ name: 'postgres', image: 'postgres:18' })],
    });
    expect(yaml).toContain('WORKSPACE_HOST: "workspace"');
  });
});

describe('serviceConnectionEnv: the host-side address', () => {
  const svc = (name: string, port: number, httpPort?: number) =>
    resolveService({
      name,
      image: 'x',
      port,
      ...(httpPort !== undefined ? { httpPort } : {}),
    });

  it('gives every reachable service a PUBLIC_URL under the workbench alias', () => {
    const env = serviceConnectionEnv(
      [
        svc('caddy', 81, 81),
        svc('keycloak', 8080, 8080),
        svc('postgres', 5432),
      ],
      { containerName: 'acme' },
    );
    expect(env.CADDY_PUBLIC_URL).toBe('http://acme-caddy.localhost');
    expect(env.KEYCLOAK_PUBLIC_URL).toBe('http://acme-keycloak.localhost');
    // a backing store is not reachable, so it gets no outside address
    expect(env.POSTGRES_PUBLIC_URL).toBeUndefined();
  });

  it('spells out a non-default proxy host port, so the value matches the browser', () => {
    const env = serviceConnectionEnv([svc('caddy', 81, 81)], {
      containerName: 'acme',
      hostPort: 8080,
    });
    expect(env.CADDY_PUBLIC_URL).toBe('http://acme-caddy.localhost:8080');
  });

  it('emits the address even for a service without connection templates', () => {
    // `connectionEnv` and reachability are independent: a hand-written service
    // with an httpPort and no templates still has an outside address.
    const env = serviceConnectionEnv([svc('front', 8080, 8080)], {
      containerName: 'acme',
    });
    expect(env.FRONT_PUBLIC_URL).toBe('http://acme-front.localhost');
  });

  it('omits it without a workbench name, since the alias carries one', () => {
    expect(serviceConnectionEnv([svc('caddy', 81, 81)]).CADDY_PUBLIC_URL).toBe(
      undefined,
    );
  });
});

describe('deriveServiceName', () => {
  it('takes the image leaf, strips tag/registry, sanitises', () => {
    expect(deriveServiceName('rustfs/rustfs:latest')).toBe('rustfs');
    expect(deriveServiceName('postgres:16-alpine')).toBe('postgres');
    expect(deriveServiceName('ghcr.io/foo/Bar:1')).toBe('bar');
    expect(deriveServiceName('ghcr.io:5000/x/app')).toBe('app');
  });
});

describe('serviceDefersStart (ADR 0025)', () => {
  it('is false for an unknown / renamed service', () => {
    expect(serviceDefersStart({ name: 'not-a-catalog-service' })).toBe(false);
    expect(serviceDefersStart({ name: 'my-renamed-keycloak' })).toBe(false);
  });

  it('does not defer the ordinary infra services', () => {
    // Deferral is opt-in per descriptor; backing stores must come up with
    // the workspace so post-create (migrations/seeds) can reach them.
    for (const svc of ['postgres', 'mysql', 'mssql', 'mongodb', 'redis']) {
      expect(serviceDefersStart({ name: svc })).toBe(false);
    }
  });
});

describe('serviceVolumeHostDirs', () => {
  const svc = (volumes: string[]): ResolvedService => ({
    name: 'keycloak',
    image: 'quay.io/keycloak/keycloak:26.6',
    env: {},
    volumes,
  });

  it('ignores the data: shorthand (handled via the per-service data dir)', () => {
    expect(serviceVolumeHostDirs([svc(['data:/opt/keycloak/data'])])).toEqual(
      [],
    );
  });

  it('pre-creates a directory-looking host source (e.g. a theme dir)', () => {
    expect(
      serviceVolumeHostDirs([
        svc(['projects/app/keycloak/theme:/opt/keycloak/themes/app']),
      ]),
    ).toEqual(['projects/app/keycloak/theme']);
  });

  it('pre-creates only the PARENT of a file-looking host source', () => {
    expect(
      serviceVolumeHostDirs([
        svc([
          'projects/app/keycloak/realm.json:/opt/keycloak/data/import/app.json:ro',
        ]),
      ]),
    ).toEqual(['projects/app/keycloak']);
  });

  it('strips a leading ./ from the source path', () => {
    expect(
      serviceVolumeHostDirs([svc(['./config/keycloak:/opt/keycloak/conf'])]),
    ).toEqual(['config/keycloak']);
  });

  it('skips sources at/under a configured repo clone target (clone provides them)', () => {
    // The repo `app` clones into projects/app; pre-creating a dir there would
    // make projects/app exist and silently skip the clone-guard (ADR 0025).
    const dirs = serviceVolumeHostDirs(
      [svc(['projects/app/keycloak/theme:/opt/keycloak/themes/app'])],
      [{ url: 'https://example.com/app.git', path: 'app' }],
    );
    expect(dirs).toEqual([]);
  });

  it('still pre-creates sources NOT covered by a repo clone target', () => {
    const dirs = serviceVolumeHostDirs(
      [svc(['projects/other/keycloak/theme:/opt/keycloak/themes/app'])],
      [{ url: 'https://example.com/app.git', path: 'app' }],
    );
    expect(dirs).toEqual(['projects/other/keycloak/theme']);
  });

  it('dedupes repeated sources across services', () => {
    expect(
      serviceVolumeHostDirs([svc(['shared/conf:/a']), svc(['shared/conf:/b'])]),
    ).toEqual(['shared/conf']);
  });
});

describe('resolveService', () => {
  it('normalizes an object, defaulting env/volumes to empty', () => {
    expect(
      resolveService({
        name: 'rustfs',
        image: 'rustfs/rustfs:latest',
        port: 9000,
        env: { RUSTFS_ACCESS_KEY: '${S3_ACCESS_KEY}' },
      }),
    ).toEqual({
      name: 'rustfs',
      image: 'rustfs/rustfs:latest',
      port: 9000,
      env: { RUSTFS_ACCESS_KEY: '${S3_ACCESS_KEY}' },
      volumes: [],
    });
  });
});

describe('env-file parsing + interpolation', () => {
  it('parses KEY=VALUE, skips comments/blanks, strips quotes, honors export', () => {
    const parsed = parseEnvFile(
      [
        '# a comment',
        '',
        'PG_DB=logoscraper',
        'export PG_USER=app',
        'PG_PASSWORD="s3cr#et: value"',
        "S3_ACCESS_KEY='quoted'",
        'not a valid line',
      ].join('\n'),
    );
    expect(parsed).toEqual({
      PG_DB: 'logoscraper',
      PG_USER: 'app',
      PG_PASSWORD: 's3cr#et: value',
      S3_ACCESS_KEY: 'quoted',
    });
  });

  it('substitutes ${VAR} and reports missing names', () => {
    const ok = interpolate('${A}-x', { A: '1' });
    expect(ok).toEqual({ value: '1-x', missing: [] });

    const bad = interpolate('${A}-${B}', { A: '1' });
    expect(bad.value).toBe('1-${B}'); // missing left visible
    expect(bad.missing).toEqual(['B']);
  });

  it('leaves a bare $VAR (no braces) untouched', () => {
    expect(interpolate('cost is $5', {}).missing).toEqual([]);
  });

  it('interpolates service env + command and aggregates every missing var', () => {
    const services: ResolvedService[] = [
      {
        name: 'postgres',
        image: 'postgres:16-alpine',
        env: { POSTGRES_PASSWORD: '${PG_PASSWORD}', POSTGRES_DB: 'fixed' },
        volumes: [],
      },
      {
        name: 'rustfs',
        image: 'rustfs/rustfs:latest',
        env: { RUSTFS_ACCESS_KEY: '${S3_KEY}' },
        volumes: [],
      },
    ];
    const result = interpolateServices(services, { PG_PASSWORD: 'hunter2' });
    expect(result.services[0]!.env.POSTGRES_PASSWORD).toBe('hunter2');
    expect(result.missing).toEqual([
      { location: 'services.rustfs.env.RUSTFS_ACCESS_KEY', name: 'S3_KEY' },
    ]);
  });

  it('resolves ${VAR} in feature option strings; non-strings pass through', () => {
    const out = interpolateFeatureOptions(
      [
        { ref: 'a', options: { apiKey: '${ANTHROPIC_API_KEY}' } },
        {
          ref: 'b',
          options: { rovodev: true, apiToken: '${ATLASSIAN_TOKEN}' },
        },
      ],
      { ANTHROPIC_API_KEY: 'sk-ant-xxx', ATLASSIAN_TOKEN: 'ATATT-yyy' },
    );
    expect(out[0]!.options!.apiKey).toBe('sk-ant-xxx');
    expect(out[1]!.options!.rovodev).toBe(true); // non-string passes through
    expect(out[1]!.options!.apiToken).toBe('ATATT-yyy');
  });

  it('turns a missing OR empty feature-option var into "" (→ transform skips → inherit default / unset)', () => {
    const out = interpolateFeatureOptions(
      [
        { ref: 'a', options: { apiKey: '${NOPE}' } }, // missing var
        { ref: 'b', options: { apiToken: '${BLANK}' } }, // present but empty
      ],
      { BLANK: '   ' },
    );
    expect(out[0]!.options!.apiKey).toBe('');
    expect(out[1]!.options!.apiToken).toBe('');
  });
});

describe('mergeEnvLayers', () => {
  it('a non-empty higher layer wins over a lower one', () => {
    expect(
      mergeEnvLayers(
        { GITHUB_API_TOKEN: 'global' },
        { GITHUB_API_TOKEN: 'local' },
      ),
    ).toEqual({ GITHUB_API_TOKEN: 'local' });
  });

  it('a blank higher layer falls through to a non-empty lower one', () => {
    // The bug: `init` seeds `<name>.env` with `GITHUB_API_TOKEN=`, which
    // must NOT mask the value in monoceros-config.env.
    expect(
      mergeEnvLayers({ GITHUB_API_TOKEN: 'global' }, { GITHUB_API_TOKEN: '' }),
    ).toEqual({ GITHUB_API_TOKEN: 'global' });
    expect(
      mergeEnvLayers(
        { GITHUB_API_TOKEN: 'global' },
        { GITHUB_API_TOKEN: '   ' },
      ),
    ).toEqual({ GITHUB_API_TOKEN: 'global' });
  });

  it('a key blank in every layer stays present as ""', () => {
    expect(mergeEnvLayers({ X: '' }, { X: '' })).toEqual({ X: '' });
  });

  it('later non-empty layers still override earlier ones (opts.env seam)', () => {
    expect(
      mergeEnvLayers({ X: 'global' }, { X: '' }, { X: 'override' }),
    ).toEqual({ X: 'override' });
  });
});

describe('git identity placeholders', () => {
  it('hasVarPlaceholder detects ${VAR}, ignores plain text', () => {
    expect(hasVarPlaceholder('${GIT_USER_EMAIL}')).toBe(true);
    expect(hasVarPlaceholder('tk@conciso.de')).toBe(false);
    expect(hasVarPlaceholder('cost is $5')).toBe(false); // bare $ ignored
  });

  it('resolveGitUserFields resolves present vars', () => {
    const r = resolveGitUserFields(
      { name: '${GIT_USER_NAME}', email: '${GIT_USER_EMAIL}' },
      { GIT_USER_NAME: 'Thorsten', GIT_USER_EMAIL: 'tk@conciso.de' },
    );
    expect(r.name.value).toBe('Thorsten');
    expect(r.email.value).toBe('tk@conciso.de');
  });

  it('resolveGitUserFields yields no value for a missing var (climb cascade)', () => {
    const r = resolveGitUserFields(
      { name: '${GIT_USER_NAME}', email: '${GIT_USER_EMAIL}' },
      { GIT_USER_NAME: 'Thorsten' }, // email var absent
    );
    expect(r.name.value).toBe('Thorsten');
    expect(r.email.value).toBeUndefined();
  });

  it('resolveGitUserFields treats a seeded-but-empty var as no value (climb cascade)', () => {
    const r = resolveGitUserFields(
      { name: '${GIT_USER_NAME}', email: '${GIT_USER_EMAIL}' },
      { GIT_USER_NAME: '', GIT_USER_EMAIL: '   ' }, // present but blank
    );
    expect(r.name.value).toBeUndefined();
    expect(r.email.value).toBeUndefined();
  });

  it('resolveGitUserFields passes literal values through (trimmed)', () => {
    const r = resolveGitUserFields(
      { name: 'Plain Name', email: 'plain@example.com' },
      {},
    );
    expect(r.name.value).toBe('Plain Name');
    expect(r.email.value).toBe('plain@example.com');
  });
});

describe('buildComposeYaml — generic service objects', () => {
  it('emits image, env (quoted), data + host-relative volumes, healthcheck, restart', () => {
    const services: ResolvedService[] = [
      {
        name: 'postgres',
        image: 'postgres:16-alpine',
        port: 5432,
        env: { POSTGRES_DB: 'logoscraper', POSTGRES_PASSWORD: 'p@ss: word' },
        volumes: [
          'data:/var/lib/postgresql/data',
          'projects/logoscraper/init.sql:/docker-entrypoint-initdb.d/init.sql:ro',
        ],
        healthcheck: { test: 'pg_isready -U app', interval: '10s', retries: 5 },
        restart: 'unless-stopped',
      },
    ];
    const yaml = buildComposeYaml({ ...base, services });

    expect(yaml).toContain('  postgres:');
    expect(yaml).toContain('    image: postgres:16-alpine');
    expect(yaml).toContain('    restart: unless-stopped');
    // env values are always double-quoted so special chars survive
    expect(yaml).toContain('      POSTGRES_DB: "logoscraper"');
    expect(yaml).toContain('      POSTGRES_PASSWORD: "p@ss: word"');
    // data: shorthand → per-service docker volume; host path → ../<path>
    expect(yaml).toContain(
      '      - monoceros-logoscraper-data-postgres:/var/lib/postgresql/data',
    );
    expect(yaml).toContain(
      '      - ../projects/logoscraper/init.sql:/docker-entrypoint-initdb.d/init.sql:ro',
    );
    expect(yaml).toContain('    healthcheck:');
    expect(yaml).toContain('      test: "pg_isready -U app"');
    expect(yaml).toContain('      interval: 10s');
    expect(yaml).toContain('      retries: 5');
    // the internal port is NOT a compose host mapping
    expect(yaml).not.toMatch(/^\s*ports:/m);
  });

  it('defaults a service with no explicit restart to unless-stopped (issue #22)', () => {
    const yaml = buildComposeYaml({
      ...base,
      services: [{ name: 'redis', image: 'redis:7', env: {}, volumes: [] }],
    });
    // Workspace + redis both carry the default, so the group comes back
    // together: two `restart: unless-stopped` lines.
    expect(yaml.match(/restart: unless-stopped/g)).toHaveLength(2);
  });

  it('honors an explicit per-service restart over the default (issue #22)', () => {
    const yaml = buildComposeYaml({
      ...base,
      services: [
        {
          name: 'redis',
          image: 'redis:7',
          env: {},
          volumes: [],
          restart: 'no',
        },
      ],
    });
    // redis opts out with `no`; the workspace keeps the default (one match).
    expect(yaml).toContain('    restart: no');
    expect(yaml.match(/restart: unless-stopped/g)).toHaveLength(1);
  });

  it('emits `user:` for a service that sets it, omits it otherwise', () => {
    const withUser = buildComposeYaml({
      ...base,
      services: [
        {
          name: 'rustfs',
          image: 'rustfs/rustfs:latest',
          user: '0:0',
          env: {},
          volumes: [],
        },
      ],
    });
    // Lets a fixed-non-root-uid image write its bind-mounted data dir on
    // native Linux (rustfs would otherwise exit FATAL "Read-only file
    // system"). composeScalar double-quotes the value.
    expect(withUser).toContain('    user: "0:0"');

    const noUser = buildComposeYaml({
      ...base,
      services: [{ name: 'redis', image: 'redis:7', env: {}, volumes: [] }],
    });
    expect(noUser).not.toMatch(/^\s*user:/m);
  });

  it('renders a healthcheck exec-array as a compose flow sequence', () => {
    const services: ResolvedService[] = [
      {
        name: 'postgres',
        image: 'postgres:18',
        env: {},
        volumes: [],
        healthcheck: {
          test: ['CMD', 'pg_isready', '-U', 'app'],
          interval: '10s',
          retries: 5,
        },
      },
    ];
    const yaml = buildComposeYaml({ ...base, services });
    expect(yaml).toContain('      test: ["CMD", "pg_isready", "-U", "app"]');
  });

  it('strips a leading ./ from a host volume source', () => {
    const services: ResolvedService[] = [
      {
        name: 'pg',
        image: 'postgres:18',
        env: {},
        volumes: [
          './projects/app/init.sql:/docker-entrypoint-initdb.d/x.sql:ro',
        ],
      },
    ];
    const yaml = buildComposeYaml({ ...base, services });
    expect(yaml).toContain(
      '      - ../projects/app/init.sql:/docker-entrypoint-initdb.d/x.sql:ro',
    );
  });

  it('rejects a docker named volume but accepts data: and ./ paths', () => {
    const make = (vol: string) =>
      validateConfig({
        schemaVersion: 1,
        name: 'demo',
        services: [{ name: 'svc', image: 'x:1', volumes: [vol] }],
      });
    expect(() => make('rustfs_data:/data')).toThrow(/Invalid volume/);
    expect(() => make('data:/data')).not.toThrow();
    expect(() => make('./config:/etc/app')).not.toThrow();
    expect(() => make('projects/app/init.sql:/x.sql:ro')).not.toThrow();
  });

  it('interpolates ${VAR} in healthcheck + image, not just env', () => {
    const services: ResolvedService[] = [
      {
        name: 'pg',
        image: 'postgres:${PG_TAG}',
        env: { POSTGRES_USER: '${PG_USER}' },
        volumes: [],
        healthcheck: { test: ['CMD', 'pg_isready', '-U', '${PG_USER}'] },
      },
    ];
    const { services: out, missing } = interpolateServices(services, {
      PG_TAG: '16-alpine',
      PG_USER: 'app',
    });
    expect(missing).toEqual([]);
    expect(out[0]!.image).toBe('postgres:16-alpine');
    expect(out[0]!.healthcheck!.test).toEqual([
      'CMD',
      'pg_isready',
      '-U',
      'app',
    ]);
  });

  it('round-trips the logoscraper-shaped yml through schema → options → compose', () => {
    const config = validateConfig({
      schemaVersion: 1,
      name: 'logoscraper',
      services: [
        {
          name: 'postgres',
          image: 'postgres:16-alpine',
          env: { POSTGRES_DB: 'logoscraper' },
          volumes: ['data:/var/lib/postgresql/data'],
        },
        {
          name: 'rustfs',
          image: 'rustfs/rustfs:latest',
          port: 9000,
          env: { RUSTFS_ACCESS_KEY: 'static-key' },
        },
      ],
    });
    const opts = solutionConfigToCreateOptions(config);
    expect(opts.services.map((s) => s.name)).toEqual(['postgres', 'rustfs']);
    const yaml = buildComposeYaml(opts);
    expect(yaml).toContain('  postgres:');
    expect(yaml).toContain('  rustfs:');
    expect(yaml).toContain('    image: rustfs/rustfs:latest');
  });
});

describe('serviceConnectionEnv', () => {
  const pgConn = {
    URL: 'postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@${host}:${port}/${POSTGRES_DB}',
    HOST: '${host}',
    PORT: '${port}',
    USER: '${POSTGRES_USER}',
    PASSWORD: '${POSTGRES_PASSWORD}',
    DB: '${POSTGRES_DB}',
  };
  const pg: ResolvedService = {
    name: 'postgres',
    image: 'postgres:18',
    port: 5432,
    env: {
      POSTGRES_USER: 'monoceros',
      POSTGRES_PASSWORD: 'monoceros',
      POSTGRES_DB: 'monoceros',
    },
    volumes: [],
    connectionEnv: pgConn,
  };
  const redis: ResolvedService = {
    name: 'redis',
    image: 'redis:7',
    port: 6379,
    env: {},
    volumes: [],
    connectionEnv: {
      URL: 'redis://${host}:${port}',
      HOST: '${host}',
      PORT: '${port}',
    },
  };
  const mysql: ResolvedService = {
    name: 'mysql',
    image: 'mysql:8',
    port: 3306,
    env: { MYSQL_ROOT_PASSWORD: 'monoceros', MYSQL_DATABASE: 'monoceros' },
    volumes: [],
    connectionEnv: {
      URL: 'mysql://root:${MYSQL_ROOT_PASSWORD}@${host}:${port}/${MYSQL_DATABASE}',
      HOST: '${host}',
      PORT: '${port}',
      USER: 'root',
      PASSWORD: '${MYSQL_ROOT_PASSWORD}',
      DB: '${MYSQL_DATABASE}',
    },
  };
  // A genuinely non-catalog service (clickhouse isn't curated) — no catalog
  // connectionEnv to fall back to.
  const custom: ResolvedService = {
    name: 'clickhouse',
    image: 'clickhouse/clickhouse-server:latest',
    port: 8123,
    env: {},
    volumes: [],
  };

  it('derives POSTGRES_* (name-prefixed) for postgres', () => {
    expect(serviceConnectionEnv([pg])).toEqual({
      POSTGRES_URL: 'postgresql://monoceros:monoceros@postgres:5432/monoceros',
      POSTGRES_HOST: 'postgres',
      POSTGRES_PORT: '5432',
      POSTGRES_USER: 'monoceros',
      POSTGRES_PASSWORD: 'monoceros',
      POSTGRES_DB: 'monoceros',
    });
  });

  it('derives REDIS_* for redis', () => {
    expect(serviceConnectionEnv([redis])).toEqual({
      REDIS_URL: 'redis://redis:6379',
      REDIS_HOST: 'redis',
      REDIS_PORT: '6379',
    });
  });

  it('skips services without a connectionEnv (custom images)', () => {
    expect(serviceConnectionEnv([custom])).toEqual({});
  });

  it('multiple databases coexist without collision (no bare DATABASE_URL)', () => {
    const env = serviceConnectionEnv([mysql, pg]);
    expect(env.POSTGRES_URL).toBe(
      'postgresql://monoceros:monoceros@postgres:5432/monoceros',
    );
    expect(env.MYSQL_URL).toBe('mysql://root:monoceros@mysql:3306/monoceros');
    // No bare DATABASE_URL / PGHOST to clobber.
    expect(env.DATABASE_URL).toBeUndefined();
    expect(env.PGHOST).toBeUndefined();
  });

  it('looks up the catalog by name when the service has no connectionEnv (real yml path)', () => {
    // The yml serializer does NOT write a connectionEnv block, so a parsed
    // curated service has none — serviceConnectionEnv must fall back to the
    // catalog by name. (Regression: reading only svc.connectionEnv yielded an
    // empty workspace env.)
    const fromYml: ResolvedService = {
      name: 'postgres',
      image: 'postgres:18',
      port: 5432,
      env: {
        POSTGRES_USER: 'monoceros',
        POSTGRES_PASSWORD: 'monoceros',
        POSTGRES_DB: 'monoceros',
      },
      volumes: [],
    };
    expect(fromYml.connectionEnv).toBeUndefined();
    const env = serviceConnectionEnv([fromYml]);
    expect(env.POSTGRES_URL).toBe(
      'postgresql://monoceros:monoceros@postgres:5432/monoceros',
    );
    expect(env.POSTGRES_HOST).toBe('postgres');
  });

  it('a renamed instance with no connectionEnv gets none (function contract)', () => {
    // Function contract in isolation: catalog lookup is by name, and a custom
    // name (`analytics`) is not a catalog id, so an object with no block yields
    // nothing. In the real pipeline this case does not occur — the serializer
    // (renderServiceObjectBody) always writes the block, so a parsed renamed
    // instance carries its templates (see modify-yml.test.ts `--as`).
    const analytics: ResolvedService = {
      name: 'analytics',
      image: 'postgres:18',
      port: 5432,
      env: {},
      volumes: [],
    };
    expect(serviceConnectionEnv([analytics])).toEqual({});
  });

  it('an explicit connectionEnv on the service is honoured and travels with a rename', () => {
    const analytics: ResolvedService = { ...pg, name: 'analytics' };
    const env = serviceConnectionEnv([analytics]);
    expect(env.ANALYTICS_URL).toBe(
      'postgresql://monoceros:monoceros@analytics:5432/monoceros',
    );
    expect(env.POSTGRES_URL).toBeUndefined();
  });

  it('two instances of the same engine do not collide', () => {
    const analytics: ResolvedService = { ...pg, name: 'analytics' };
    const env = serviceConnectionEnv([pg, analytics]);
    expect(env.POSTGRES_URL).toContain('@postgres:5432/');
    expect(env.ANALYTICS_URL).toContain('@analytics:5432/');
  });

  it('curates the new service wave with connection URLs', () => {
    for (const name of ['pgvector', 'mongodb', 'rustfs', 'mailpit']) {
      expect(isCuratedService(name)).toBe(true);
      expect(expandCuratedService(name).connectionEnv?.URL).toBeTruthy();
    }
  });

  it('pgvector emits PGVECTOR_* and coexists with a postgres', () => {
    const pgv = resolveService(expandCuratedService('pgvector'));
    const env = serviceConnectionEnv([
      pg,
      {
        ...pgv,
        env: {
          POSTGRES_USER: 'monoceros',
          POSTGRES_PASSWORD: 'monoceros',
          POSTGRES_DB: 'monoceros',
        },
      },
    ]);
    expect(env.PGVECTOR_URL).toBe(
      'postgresql://monoceros:monoceros@pgvector:5432/monoceros',
    );
    expect(env.POSTGRES_URL).toContain('@postgres:5432/');
  });

  it('contributes CLI client apt packages for curated services (deduped)', () => {
    const svcs = ['postgres', 'mysql', 'redis', 'pgvector', 'rustfs'].map((n) =>
      resolveService(expandCuratedService(n)),
    );
    // postgres + pgvector both → postgresql-client (deduped); rustfs → awscli.
    expect(serviceClientAptPackages(svcs)).toEqual([
      'awscli',
      'default-mysql-client',
      'postgresql-client',
      'redis-tools',
    ]);
  });

  it('no apt client for mongodb/mailpit (mongodb ships an npm client)', () => {
    const svcs = ['mongodb', 'mailpit'].map((n) =>
      resolveService(expandCuratedService(n)),
    );
    expect(serviceClientAptPackages(svcs)).toEqual([]);
  });

  it('contributes npm client tools (mongodb → mongosh; apt-only services none)', () => {
    const mongo = resolveService(expandCuratedService('mongodb'));
    expect(serviceClientNpmPackages([mongo])).toEqual(['mongosh']);
    // postgres/redis use apt clients, not npm.
    const pgRedis = ['postgres', 'redis'].map((n) =>
      resolveService(expandCuratedService(n)),
    );
    expect(serviceClientNpmPackages(pgRedis)).toEqual([]);
  });

  it('rustfs runs as root so it can write its bind-mounted /data', () => {
    // rustfs runs as a fixed non-root uid and exits if it can't write the
    // apply-created host data dir on native Linux. Catalog pins user 0:0.
    expect(expandCuratedService('rustfs').user).toBe('0:0');
  });

  it('rustfs emits S3 endpoint + keys (RUSTFS_*)', () => {
    const rustfs = resolveService(expandCuratedService('rustfs'));
    const env = serviceConnectionEnv([
      {
        ...rustfs,
        env: { RUSTFS_ACCESS_KEY: 'ak', RUSTFS_SECRET_KEY: 'sk' },
      },
    ]);
    expect(env.RUSTFS_URL).toBe('http://rustfs:9000');
    expect(env.RUSTFS_ACCESS_KEY).toBe('ak');
    expect(env.RUSTFS_SECRET_KEY).toBe('sk');
  });

  it('mssql runs as root so a restored data volume still starts', () => {
    // The image runs as uid 10001 and never fixes its data dir's ownership;
    // `restore` writes the files back root-owned and sqlservr then exits with
    // "Permission denied". Catalog pins user 0:0.
    const mssql = expandCuratedService('mssql');
    expect(mssql.user).toBe('0:0');
    expect(mssql.volumes).toEqual(['data:/var/opt/mssql']);
  });

  it('mssql seeds a policy-compliant password and accepts the EULA', () => {
    // A password that fails SQL Server's policy makes the server exit on start.
    const env = curatedServiceEnvDefaults('mssql');
    expect(env.MSSQL_SA_PASSWORD).toBe('Monoceros-dev1');
    expect(env.ACCEPT_EULA).toBe('Y');
    expect(env.MSSQL_PID).toBe('Developer');
    expect(env.MSSQL_DATABASE).toBe('monoceros');
  });

  it('mssql healthcheck creates the database the image cannot create itself', () => {
    const test = expandCuratedService('mssql').healthcheck?.test ?? [];
    expect(test.at(-1)).toBe(
      "IF DB_ID(N'${MSSQL_DATABASE}') IS NULL CREATE DATABASE [${MSSQL_DATABASE}]",
    );
    expect(test).toContain('-b');
  });

  it('mssql emits MSSQL_* and has no workspace client', () => {
    const mssql = resolveService(expandCuratedService('mssql'));
    const env = serviceConnectionEnv([
      {
        ...mssql,
        env: { MSSQL_SA_PASSWORD: 'Monoceros-dev1', MSSQL_DATABASE: 'shop' },
      },
    ]);
    expect(env.MSSQL_URL).toBe(
      'sqlserver://sa:Monoceros-dev1@mssql:1433?database=shop&TrustServerCertificate=true',
    );
    expect(env.MSSQL_USER).toBe('sa');
    expect(env.MSSQL_DB).toBe('shop');
    expect(serviceClientAptPackages([mssql])).toEqual([]);
    expect(serviceClientNpmPackages([mssql])).toEqual([]);
  });
});

describe('serviceArchitectureWarning', () => {
  const mac = { platform: 'darwin', arch: 'arm64' };
  const armLinux = { platform: 'linux', arch: 'arm64' };
  const x64 = { platform: 'linux', arch: 'x64' };
  const image = expandCuratedService('mssql').image;

  it('tells an Apple Silicon host to turn on Rosetta for the amd64-only image', () => {
    const warning = serviceArchitectureWarning(image, mac);
    expect(warning).toContain('SQL Server is built for amd64 only');
    expect(warning).toContain('Use Rosetta for x86_64/amd64 emulation');
    expect(warning).toContain(
      'https://getmonoceros.build/docs/services/mssql/#check-your-platform-first',
    );
  });

  it('tells an arm64 Linux host the image cannot run there', () => {
    expect(serviceArchitectureWarning(image, armLinux)).toContain(
      'There is no image it can run here',
    );
  });

  it('stays quiet on an amd64 host and for images built for arm64', () => {
    expect(serviceArchitectureWarning(image, x64)).toBeUndefined();
    expect(serviceArchitectureWarning('postgres:18', mac)).toBeUndefined();
    expect(
      serviceArchitectureWarning('rustfs/rustfs:latest', mac),
    ).toBeUndefined();
  });

  it('matches by image repository, so another tag still warns', () => {
    expect(
      serviceArchitectureWarning(
        'mcr.microsoft.com/mssql/server:2022-CU25-ubuntu-22.04',
        mac,
      ),
    ).toContain('Rosetta');
  });
});

describe('buildComposeYaml — workspace service connection env', () => {
  it('injects the curated-service connection env onto the workspace service', () => {
    const services: ResolvedService[] = [
      {
        name: 'postgres',
        image: 'postgres:18',
        port: 5432,
        env: {
          POSTGRES_USER: 'monoceros',
          POSTGRES_PASSWORD: 'monoceros',
          POSTGRES_DB: 'monoceros',
        },
        volumes: [],
        connectionEnv: {
          URL: 'postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@${host}:${port}/${POSTGRES_DB}',
          HOST: '${host}',
        },
      },
    ];
    const yaml = buildComposeYaml({ ...base, services });
    expect(yaml).toContain(
      '      POSTGRES_URL: "postgresql://monoceros:monoceros@postgres:5432/monoceros"',
    );
    expect(yaml).toContain('      POSTGRES_HOST: "postgres"');
  });
});

import { promises as fsp } from 'node:fs';
import os from 'node:os';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  deriveOpencodeProvider,
  parseOpencodeModel,
  validateOpencodeOptions,
  writeOpencodeConfig,
} from '../src/create/opencode-config.js';
import { resolveService } from '../src/create/catalog.js';

const OPENCODE_REF = 'ghcr.io/getmonoceros/monoceros-features/opencode:1';
const NAME = 'sandbox';

describe('deriveOpencodeProvider', () => {
  it('takes the segment before the first slash', () => {
    expect(deriveOpencodeProvider('anthropic/claude-sonnet-4-6')).toBe(
      'anthropic',
    );
    expect(deriveOpencodeProvider('openai/gpt-4o-mini')).toBe('openai');
  });

  it('returns undefined for empty or prefix-less models', () => {
    expect(deriveOpencodeProvider('')).toBeUndefined();
    expect(deriveOpencodeProvider('claude-sonnet-4-6')).toBeUndefined();
    expect(deriveOpencodeProvider('/leading-slash')).toBeUndefined();
  });
});

describe('parseOpencodeModel', () => {
  it('splits provider and model id, model id may contain slashes', () => {
    expect(parseOpencodeModel('anthropic/claude-sonnet-4-6')).toEqual({
      provider: 'anthropic',
      modelId: 'claude-sonnet-4-6',
    });
    expect(parseOpencodeModel('lmstudio/google/gemma-3n-e4b')).toEqual({
      provider: 'lmstudio',
      modelId: 'google/gemma-3n-e4b',
    });
  });

  it('returns undefined when there is no usable provider/model split', () => {
    expect(parseOpencodeModel('')).toBeUndefined();
    expect(parseOpencodeModel('bare-model')).toBeUndefined();
    expect(parseOpencodeModel('/leading')).toBeUndefined();
    expect(parseOpencodeModel('trailing/')).toBeUndefined();
  });
});

describe('writeOpencodeConfig', () => {
  let dir: string;
  const cfgPath = (): string =>
    path.join(dir, 'home', '.config', 'opencode', 'opencode.json');
  const read = async (): Promise<Record<string, unknown>> =>
    JSON.parse(await fsp.readFile(cfgPath(), 'utf8'));

  beforeEach(async () => {
    dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'mono-opencode-cfg-'));
  });
  afterEach(async () => {
    await fsp.rm(dir, { recursive: true, force: true });
  });

  // Two options that exist so a new workbench looks and behaves like the
  // last one, instead of being reconfigured by hand every time.
  it('writes the theme into tui.json and takes it out again when cleared', async () => {
    const tui = path.join(dir, 'home', '.config', 'opencode', 'tui.json');
    await writeOpencodeConfig(dir, NAME, {
      [OPENCODE_REF]: { theme: 'tokyonight' },
    });
    const cfg = JSON.parse(await fsp.readFile(tui, 'utf8')) as Record<
      string,
      unknown
    >;
    expect(cfg.theme).toBe('tokyonight');
    expect(cfg.$schema).toBe('https://opencode.ai/tui.json');
    // The yml owns the key, so emptying the option removes it. Anything
    // else would repeat the bug where a value outlived its source.
    await writeOpencodeConfig(dir, NAME, { [OPENCODE_REF]: { theme: '' } });
    expect(existsSync(tui)).toBe(false);
  });

  it('leaves the rest of tui.json alone', async () => {
    const tuiDir = path.join(dir, 'home', '.config', 'opencode');
    const tui = path.join(tuiDir, 'tui.json');
    await fsp.mkdir(tuiDir, { recursive: true });
    await fsp.writeFile(tui, JSON.stringify({ mouse: false, theme: 'old' }));
    await writeOpencodeConfig(dir, NAME, { [OPENCODE_REF]: { theme: '' } });
    const cfg = JSON.parse(await fsp.readFile(tui, 'utf8')) as Record<
      string,
      unknown
    >;
    expect(cfg.theme).toBeUndefined();
    expect(cfg.mouse).toBe(false);
  });

  // The plain switch does nothing for TypeScript here: the image's base
  // ships TypeScript 7, which has no tsserver.js, so OpenCode's built-in
  // server cannot start. The TS 7 binary speaks LSP itself, so the switch
  // registers it and takes the built-in out of the way, because in a
  // TypeScript 5 project both would diagnose the same file.
  it('registers the TypeScript 7 server and removes it again', async () => {
    await writeOpencodeConfig(dir, NAME, { [OPENCODE_REF]: { lsp: true } });
    const lsp = (await read()).lsp as Record<string, Record<string, unknown>>;
    expect(lsp.typescript).toEqual({ disabled: true });
    expect(lsp.tsgo?.command).toEqual(['tsc', '--lsp', '--stdio']);
    expect(lsp.tsgo?.extensions).toContain('.ts');
    expect(lsp.tsgo?.extensions).toContain('.js');
    await writeOpencodeConfig(dir, NAME, { [OPENCODE_REF]: { lsp: false } });
    expect('lsp' in (await read())).toBe(false);
  });

  it('leaves entries a builder added under lsp alone', async () => {
    await writeOpencodeConfig(dir, NAME, { [OPENCODE_REF]: { lsp: true } });
    const file = cfgPath();
    const cfg = JSON.parse(await fsp.readFile(file, 'utf8')) as {
      lsp: Record<string, unknown>;
    };
    cfg.lsp.bash = { disabled: true };
    await fsp.writeFile(file, JSON.stringify(cfg, null, 2));
    // Switching off takes ours out and leaves theirs standing.
    await writeOpencodeConfig(dir, NAME, { [OPENCODE_REF]: { lsp: false } });
    const after = (await read()).lsp as Record<string, unknown>;
    expect(after).toEqual({ bash: { disabled: true } });
  });

  it('writes model + derived provider key + instructions', async () => {
    await writeOpencodeConfig(dir, NAME, {
      [OPENCODE_REF]: {
        model: 'anthropic/claude-sonnet-4-6',
        apiToken: 'sk-test-123',
      },
    });
    const cfg = await read();
    expect(cfg.$schema).toBe('https://opencode.ai/config.json');
    expect(cfg.model).toBe('anthropic/claude-sonnet-4-6');
    expect(cfg.instructions).toEqual([
      `/workspaces/${NAME}/AGENTS.md`,
      `/workspaces/${NAME}/.monoceros/conventions.md`,
      `/workspaces/${NAME}/.monoceros/servers.md`,
      `/workspaces/${NAME}/.monoceros/commands.md`,
    ]);
    const provider = cfg.provider as Record<
      string,
      { options: Record<string, unknown> }
    >;
    expect(provider.anthropic!.options).toEqual({ apiKey: 'sk-test-123' });
  });

  // Without small_model, OpenCode picked google/gemini-nano-banana-2.1 on
  // OpenRouter for the session titles: an image model nobody chose.
  it('runs the small model on the chosen model and follows it on a change', async () => {
    const apply = (model: string) =>
      writeOpencodeConfig(dir, NAME, { [OPENCODE_REF]: { model } });
    await apply('openrouter/moonshotai/kimi-k3');
    expect((await read()).small_model).toBe('openrouter/moonshotai/kimi-k3');
    await apply('openrouter/moonshotai/kimi-k3.1-pro');
    expect((await read()).small_model).toBe(
      'openrouter/moonshotai/kimi-k3.1-pro',
    );
  });

  it('keeps a small_model the builder set to another model', async () => {
    await fsp.mkdir(path.dirname(cfgPath()), { recursive: true });
    await fsp.writeFile(
      cfgPath(),
      JSON.stringify({
        model: 'openrouter/moonshotai/kimi-k3',
        small_model: 'openrouter/moonshotai/kimi-k2.7-code',
      }),
    );
    await writeOpencodeConfig(dir, NAME, {
      [OPENCODE_REF]: { model: 'openrouter/moonshotai/kimi-k3.1-pro' },
    });
    expect((await read()).small_model).toBe(
      'openrouter/moonshotai/kimi-k2.7-code',
    );
  });

  // Measured on both majors: a variant on the top-level model never reaches the
  // provider, one on an agent with a model does.
  it.each(['1', '2'])(
    'puts the effort on the build and plan agents in %s.x',
    async (version) => {
      const write = (options: Record<string, string>) =>
        writeOpencodeConfig(dir, NAME, {
          [OPENCODE_REF]: { version, ...options },
        });
      await write({ model: 'a/one', effort: 'high' });
      const high = { model: 'a/one', variant: 'high' };
      expect((await read()).model).toBe('a/one');
      expect((await read()).agent).toEqual({ build: high, plan: high });

      // Follows the yml: another model, another effort, and none.
      await write({ model: 'b/two', effort: 'low' });
      const low = { model: 'b/two', variant: 'low' };
      expect((await read()).agent).toEqual({ build: low, plan: low });
      await write({ model: 'b/two' });
      expect(await read()).not.toHaveProperty('agent');
    },
  );

  it('leaves an agent the builder configured alone', async () => {
    const own = {
      build: { model: 'a/one', variant: 'max' },
      plan: { temperature: 0.1 },
    };
    await fsp.mkdir(path.dirname(cfgPath()), { recursive: true });
    await fsp.writeFile(cfgPath(), JSON.stringify({ agent: own }));
    const write = (options: Record<string, string>) =>
      writeOpencodeConfig(dir, NAME, { [OPENCODE_REF]: options });

    await write({ model: 'a/one' });
    expect((await read()).agent).toEqual(own);
    await write({ model: 'a/one', effort: 'high' });
    expect((await read()).agent).toEqual({
      build: own.build,
      plan: { temperature: 0.1, model: 'a/one', variant: 'high' },
    });
    await write({ model: 'a/one' });
    expect((await read()).agent).toEqual(own);
  });

  it('refuses an effort without a model and says what to set', () => {
    const check = (options: Record<string, string>) => () =>
      validateOpencodeOptions({ [OPENCODE_REF]: options });
    expect(check({ effort: 'high' })).toThrow(/OPENCODE_DEFAULT_MODEL/);
    expect(check({ model: 'a/one', effort: 'high' })).not.toThrow();
    expect(check({ model: 'a/one' })).not.toThrow();
    expect(check({})).not.toThrow();
  });

  it('omits model and provider when the option is empty (interactive auth)', async () => {
    await writeOpencodeConfig(dir, NAME, {
      [OPENCODE_REF]: { model: '', apiToken: '' },
    });
    const cfg = await read();
    expect(cfg.model).toBeUndefined();
    expect(cfg.small_model).toBeUndefined();
    expect(cfg.provider).toBeUndefined();
    // Instructions are written regardless of auth mode.
    expect(cfg.instructions).toEqual([
      `/workspaces/${NAME}/AGENTS.md`,
      `/workspaces/${NAME}/.monoceros/conventions.md`,
      `/workspaces/${NAME}/.monoceros/servers.md`,
      `/workspaces/${NAME}/.monoceros/commands.md`,
    ]);
  });

  it('writes model but no provider key when token is missing', async () => {
    await writeOpencodeConfig(dir, NAME, {
      [OPENCODE_REF]: { model: 'openai/gpt-4o-mini' },
    });
    const cfg = await read();
    expect(cfg.model).toBe('openai/gpt-4o-mini');
    expect(cfg.provider).toBeUndefined();
  });

  it('merges: preserves user keys, other providers, and extra instructions', async () => {
    await fsp.mkdir(path.dirname(cfgPath()), { recursive: true });
    await fsp.writeFile(
      cfgPath(),
      JSON.stringify({
        theme: 'opencode',
        instructions: ['docs/style.md'],
        provider: { openai: { options: { apiKey: 'keep-me' } } },
      }),
    );
    await writeOpencodeConfig(dir, NAME, {
      [OPENCODE_REF]: {
        model: 'anthropic/claude-sonnet-4-6',
        apiToken: 'sk-new',
      },
    });
    const cfg = await read();
    expect(cfg.theme).toBe('opencode');
    // Managed instructions come first, the user's survive and aren't duplicated.
    expect(cfg.instructions).toEqual([
      `/workspaces/${NAME}/AGENTS.md`,
      `/workspaces/${NAME}/.monoceros/conventions.md`,
      `/workspaces/${NAME}/.monoceros/servers.md`,
      `/workspaces/${NAME}/.monoceros/commands.md`,
      'docs/style.md',
    ]);
    const provider = cfg.provider as Record<
      string,
      { options: Record<string, unknown> }
    >;
    expect(provider.openai!.options).toEqual({ apiKey: 'keep-me' });
    expect(provider.anthropic!.options).toEqual({ apiKey: 'sk-new' });
  });

  it('custom mode: npm set builds a full provider block with synthesized models', async () => {
    await writeOpencodeConfig(dir, NAME, {
      [OPENCODE_REF]: {
        model: 'ollama/llama3',
        apiToken: '',
        npm: '@ai-sdk/openai-compatible',
        baseUrl: 'http://ollama:11434/v1',
      },
    });
    const cfg = await read();
    expect(cfg.model).toBe('ollama/llama3');
    const provider = cfg.provider as Record<string, Record<string, unknown>>;
    expect(provider.ollama).toEqual({
      npm: '@ai-sdk/openai-compatible',
      name: 'ollama',
      options: { baseURL: 'http://ollama:11434/v1' },
      models: { llama3: { name: 'llama3' } },
    });
  });

  it('custom mode: apiToken becomes options.apiKey for proxies that need it', async () => {
    await writeOpencodeConfig(dir, NAME, {
      [OPENCODE_REF]: {
        model: 'myproxy/some-model',
        apiToken: 'proxy-key',
        npm: '@ai-sdk/openai-compatible',
        baseUrl: 'https://proxy.example/v1',
      },
    });
    const cfg = await read();
    const provider = cfg.provider as Record<
      string,
      { options: Record<string, unknown> }
    >;
    expect(provider.myproxy!.options).toEqual({
      baseURL: 'https://proxy.example/v1',
      apiKey: 'proxy-key',
    });
  });

  it('hosted mode: an unknown provider without npm writes no provider block', async () => {
    // model points at a local provider but npm/baseUrl are missing → we
    // must not emit a half-baked provider block (the apply warns instead).
    await writeOpencodeConfig(dir, NAME, {
      [OPENCODE_REF]: { model: 'ollama/llama3', apiToken: 'whatever' },
    });
    const cfg = await read();
    expect(cfg.model).toBe('ollama/llama3');
    expect(cfg.provider).toBeUndefined();
  });

  it('custom mode: npm set but model empty writes no provider block', async () => {
    await writeOpencodeConfig(dir, NAME, {
      [OPENCODE_REF]: { model: '', npm: '@ai-sdk/openai-compatible' },
    });
    const cfg = await read();
    expect(cfg.provider).toBeUndefined();
  });

  it('pre-allows the briefing paths under external_directory (home/data stay gated)', async () => {
    await writeOpencodeConfig(dir, NAME, {
      [OPENCODE_REF]: { model: 'anthropic/claude-sonnet-4-6', apiToken: 'sk' },
    });
    const cfg = await read();
    const ext = (cfg.permission as Record<string, Record<string, unknown>>)
      .external_directory!;
    expect(ext).toEqual({
      [`/workspaces/${NAME}/*`]: 'allow',
      [`/workspaces/${NAME}/${NAME}.code-workspace`]: 'allow',
      '/tmp/*': 'allow',
      '/usr/*': 'allow',
      [`/workspaces/${NAME}/home/*`]: 'deny',
      [`/workspaces/${NAME}/data/*`]: 'deny',
      [`/workspaces/${NAME}/.devcontainer/*`]: 'deny',
      [`/workspaces/${NAME}/.monoceros/git-credentials`]: 'deny',
    });
  });

  // A real run: twg writes each call's output to a fresh
  // /tmp/twg/<time>/run.<id>/stdout.json, and OpenCode asked for every one.
  it('allows /tmp, where tools like twg leave their output', async () => {
    await writeOpencodeConfig(dir, NAME, { [OPENCODE_REF]: {} });
    const cfg = await read();
    const ext = (cfg.permission as Record<string, Record<string, unknown>>)
      .external_directory!;
    expect(ext['/tmp/*']).toBe('allow');
  });

  // A real run: the planner looked for an installed Playwright in
  // /usr/local/lib/node_modules and stopped at a question.
  it('allows /usr, where the installed programs are', async () => {
    await writeOpencodeConfig(dir, NAME, { [OPENCODE_REF]: { version: '2' } });
    const cfg = await read();
    const ext = (cfg.permission as Record<string, Record<string, unknown>>)
      .external_directory!;
    expect(ext['/usr/*']).toBe('allow');
    expect(Object.keys(ext).indexOf('/usr/*')).toBeGreaterThan(
      Object.keys(ext).indexOf('*'),
    );
  });

  it('keeps the closed paths closed and after the allow', async () => {
    await writeOpencodeConfig(dir, NAME, { [OPENCODE_REF]: {} });
    const cfg = await read();
    const ext = (cfg.permission as Record<string, Record<string, unknown>>)
      .external_directory!;
    const keys = Object.keys(ext);
    const allowAt = keys.indexOf(`/workspaces/${NAME}/*`);
    for (const closed of [
      `/workspaces/${NAME}/home/*`,
      `/workspaces/${NAME}/data/*`,
      `/workspaces/${NAME}/.devcontainer/*`,
      `/workspaces/${NAME}/.monoceros/git-credentials`,
    ]) {
      expect(ext[closed], closed).toBe('deny');
      expect(
        keys.indexOf(closed),
        `${closed} must come after the allow`,
      ).toBeGreaterThan(allowAt);
    }
  });

  // The bug this closes: every path in `instructions` sits at the workspace
  // root, so an agent started in a project subdir was outside its own briefing
  // and got an access prompt for the files this function had just told it to
  // read. It asked for `.monoceros/servers.md` on the way to learning how to
  // start a server.
  it('allows every file it lists in instructions', async () => {
    await writeOpencodeConfig(dir, NAME, { [OPENCODE_REF]: {} }, [
      resolveService({ name: 'postgres', image: 'postgres:18' }),
    ]);
    const cfg = await read();
    const ext = (cfg.permission as Record<string, Record<string, unknown>>)
      .external_directory!;
    const allowed = Object.entries(ext)
      .filter(([, v]) => v === 'allow')
      .map(([k]) => k);
    const covers = (file: string): boolean =>
      allowed.some((rule) =>
        rule.endsWith('/*')
          ? file.startsWith(rule.slice(0, -1))
          : rule === file,
      );
    for (const file of cfg.instructions as string[]) {
      expect(covers(file), `${file} is not pre-allowed`).toBe(true);
    }
  });

  it('keeps the git credentials denied even though .monoceros/* is allowed', async () => {
    await writeOpencodeConfig(dir, NAME, { [OPENCODE_REF]: {} });
    const cfg = await read();
    const ext = (cfg.permission as Record<string, Record<string, unknown>>)
      .external_directory!;
    // Last matching rule wins in OpenCode, so the deny has to come after the
    // directory allow it carves out of.
    const keys = Object.keys(ext);
    expect(ext[`/workspaces/${NAME}/.monoceros/git-credentials`]).toBe('deny');
    expect(
      keys.indexOf(`/workspaces/${NAME}/.monoceros/git-credentials`),
    ).toBeGreaterThan(keys.indexOf(`/workspaces/${NAME}/.monoceros/*`));
  });

  it('leaves a string-valued permission policy untouched', async () => {
    await fsp.mkdir(path.dirname(cfgPath()), { recursive: true });
    await fsp.writeFile(cfgPath(), JSON.stringify({ permission: 'allow' }));
    await writeOpencodeConfig(dir, NAME, { [OPENCODE_REF]: {} });
    const cfg = await read();
    expect(cfg.permission).toBe('allow');
  });

  it('merges external_directory: keeps user entries, adds the workspace', async () => {
    await fsp.mkdir(path.dirname(cfgPath()), { recursive: true });
    await fsp.writeFile(
      cfgPath(),
      JSON.stringify({
        permission: {
          bash: 'allow',
          external_directory: { '/data/*': 'allow' },
        },
      }),
    );
    await writeOpencodeConfig(dir, NAME, { [OPENCODE_REF]: {} });
    const cfg = await read();
    const perm = cfg.permission as Record<string, unknown>;
    expect(perm.bash).toBe('allow');
    const ext = perm.external_directory as Record<string, unknown>;
    expect(ext['/data/*']).toBe('allow');
    expect(ext[`/workspaces/${NAME}/*`]).toBe('allow');
  });

  // OpenCode does not follow the `@`-imports in AGENTS.md the way Claude
  // Code does, so every briefing file it should see has to be listed here.
  it('lists .monoceros/deploy.md when a service carries a pipeline shape', async () => {
    await writeOpencodeConfig(dir, NAME, { [OPENCODE_REF]: {} }, [
      resolveService({ name: 'postgres', image: 'postgres:18' }),
    ]);
    const cfg = await read();
    expect(cfg.instructions).toEqual([
      `/workspaces/${NAME}/AGENTS.md`,
      `/workspaces/${NAME}/.monoceros/conventions.md`,
      `/workspaces/${NAME}/.monoceros/servers.md`,
      `/workspaces/${NAME}/.monoceros/commands.md`,
      `/workspaces/${NAME}/.monoceros/deploy.md`,
    ]);
  });

  it('drops the deploy.md entry again when that service leaves the yml', async () => {
    await writeOpencodeConfig(dir, NAME, { [OPENCODE_REF]: {} }, [
      resolveService({ name: 'postgres', image: 'postgres:18' }),
    ]);
    // Re-apply without the service: writeBriefing deletes the file, so a
    // leftover entry would point OpenCode at a missing path.
    await writeOpencodeConfig(dir, NAME, { [OPENCODE_REF]: {} }, [
      resolveService({ name: 'weird', image: 'acme/weird:1' }),
    ]);
    const cfg = await read();
    expect(cfg.instructions).toEqual([
      `/workspaces/${NAME}/AGENTS.md`,
      `/workspaces/${NAME}/.monoceros/conventions.md`,
      `/workspaces/${NAME}/.monoceros/servers.md`,
      `/workspaces/${NAME}/.monoceros/commands.md`,
    ]);
  });

  it('is a no-op when no opencode feature is present', async () => {
    const { existsSync } = await import('node:fs');
    await writeOpencodeConfig(dir, NAME, {
      'ghcr.io/getmonoceros/monoceros-features/claude-code:1': {},
    });
    expect(existsSync(cfgPath())).toBe(false);
  });

  describe('OpenCode 2', () => {
    const conf = (...p: string[]): string =>
      path.join(dir, 'home', '.config', 'opencode', ...p);
    const json = async (file: string): Promise<Record<string, unknown>> =>
      JSON.parse(await fsp.readFile(file, 'utf8'));
    const external = async (): Promise<Record<string, unknown>> =>
      ((await read()).permission as Record<string, Record<string, unknown>>)
        .external_directory!;

    // It allows everything outside the project on its own; the last matching
    // rule wins, so the one that asks has to come first.
    it('asks for access outside the workspace, before every other rule', async () => {
      await writeOpencodeConfig(dir, NAME, {
        [OPENCODE_REF]: { version: '2' },
      });
      const ext = await external();
      expect(Object.keys(ext)[0]).toBe('*');
      expect(ext['*']).toBe('ask');
      expect(ext[`/workspaces/${NAME}/*`]).toBe('allow');
      expect(ext[`/workspaces/${NAME}/home/*`]).toBe('deny');
    });

    it('lets the agent read its own output files and its skills', async () => {
      await writeOpencodeConfig(dir, NAME, {
        [OPENCODE_REF]: { version: '2' },
      });
      const ext = await external();
      expect(ext['~/.local/share/opencode/shell/*']).toBe('allow');
      expect(ext['~/.config/opencode/skills/*']).toBe('allow');
    });

    // Its shell tool does not check the paths of a command, so a `cat` would
    // read what the read tool is denied.
    it("closes the denied paths in the shell, behind the builder's rules", async () => {
      await fsp.mkdir(conf(), { recursive: true });
      await fsp.writeFile(
        cfgPath(),
        JSON.stringify({ permission: { bash: { 'rm *': 'ask' } } }),
      );
      const bash = async (): Promise<Record<string, unknown>> =>
        ((await read()).permission as Record<string, Record<string, unknown>>)
          .bash!;
      await writeOpencodeConfig(dir, NAME, {
        [OPENCODE_REF]: { version: '2' },
      });
      const rules = await bash();
      expect(Object.keys(rules)[0]).toBe('rm *');
      expect(rules['*.monoceros/git-credentials*']).toBe('deny');
      for (const closed of ['home', 'data', '.devcontainer']) {
        expect(rules[`*/workspaces/${NAME}/${closed}/*`], closed).toBe('deny');
      }

      await fsp.writeFile(
        cfgPath(),
        JSON.stringify({ permission: { bash: 'ask' } }),
      );
      await writeOpencodeConfig(dir, NAME, {
        [OPENCODE_REF]: { version: '2' },
      });
      expect(Object.entries(await bash())[0]).toEqual(['*', 'ask']);
    });

    it('writes no such rule for OpenCode 1, which asks on its own', async () => {
      for (const version of ['', '1', '1.19.5']) {
        await writeOpencodeConfig(dir, NAME, { [OPENCODE_REF]: { version } });
        expect(await external()).not.toHaveProperty(['*']);
      }
    });

    it("moves the rule to the front of a 1.x file and keeps a builder's own", async () => {
      await writeOpencodeConfig(dir, NAME, { [OPENCODE_REF]: {} });
      await writeOpencodeConfig(dir, NAME, {
        [OPENCODE_REF]: { version: '2' },
      });
      expect(Object.keys(await external())[0]).toBe('*');

      const cfg = await read();
      (
        cfg.permission as Record<string, Record<string, unknown>>
      ).external_directory!['*'] = 'allow';
      await fsp.writeFile(cfgPath(), JSON.stringify(cfg));
      await writeOpencodeConfig(dir, NAME, {
        [OPENCODE_REF]: { version: '2' },
      });
      expect((await external())['*']).toBe('allow');
    });

    it('writes the theme into cli.json and leaves the rest of it alone', async () => {
      await writeOpencodeConfig(dir, NAME, {
        [OPENCODE_REF]: { version: '2', theme: 'tokyonight' },
      });
      expect(await json(conf('cli.json'))).toEqual({
        $schema: 'https://opencode.ai/v2/cli.json',
        theme: { name: 'tokyonight' },
      });
      expect(existsSync(conf('tui.json'))).toBe(false);

      await fsp.writeFile(
        conf('cli.json'),
        JSON.stringify({ theme: { name: 'x', mode: 'dark' }, mouse: false }),
      );
      await writeOpencodeConfig(dir, NAME, {
        [OPENCODE_REF]: { version: '2', theme: 'catppuccin' },
      });
      expect(await json(conf('cli.json'))).toEqual({
        theme: { name: 'catppuccin', mode: 'dark' },
        mouse: false,
      });
    });

    // The TUI writes the theme picked in it to the same key.
    it('leaves a theme picked in the TUI alone when the option is empty', async () => {
      await fsp.mkdir(conf(), { recursive: true });
      const picked = JSON.stringify({ theme: { name: 'gruvbox' } });
      await fsp.writeFile(conf('cli.json'), picked);
      await writeOpencodeConfig(dir, NAME, {
        [OPENCODE_REF]: { version: '2', theme: '' },
      });
      expect(await fsp.readFile(conf('cli.json'), 'utf8')).toBe(picked);
    });

    it('does not touch a cli.json it cannot read', async () => {
      await fsp.mkdir(conf(), { recursive: true });
      await fsp.writeFile(conf('cli.json'), '{ broken');
      await writeOpencodeConfig(dir, NAME, {
        [OPENCODE_REF]: { version: '2', theme: 'tokyonight' },
      });
      expect(await fsp.readFile(conf('cli.json'), 'utf8')).toBe('{ broken');
    });

    // OpenCode 2 takes the terminal settings of 1.x over once, as long as
    // there is no cli.json. Writing one first would cost the builder those.
    it('leaves the takeover of 1.x settings to the first start after a move', async () => {
      await writeOpencodeConfig(dir, NAME, {
        [OPENCODE_REF]: { version: '1', theme: 'tokyonight' },
      });
      await writeOpencodeConfig(dir, NAME, {
        [OPENCODE_REF]: { version: '2', theme: 'catppuccin' },
      });
      expect(existsSync(conf('cli.json'))).toBe(false);
      expect((await json(conf('tui.json'))).theme).toBe('catppuccin');
    });

    it('registers no language servers, which it would not run', async () => {
      await writeOpencodeConfig(dir, NAME, {
        [OPENCODE_REF]: { version: '2', lsp: true },
      });
      expect((await read()).lsp).toBeUndefined();
    });
  });
});

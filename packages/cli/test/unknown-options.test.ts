import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveCompletions } from '../src/completion/resolve.js';
import { main } from '../src/main.js';
import { findUnknownOption } from '../src/unknown-options.js';

const check = (...argv: string[]) => findUnknownOption(argv, main);

describe('findUnknownOption', () => {
  it('rejects a mistyped option and suggests the declared one', () => {
    expect(check('init', 'x', '--templte=discovery-atlassian')).toBe(
      "Unknown option --templte for monoceros init. Did you mean --template? Run 'monoceros init --help' to see the options it takes.",
    );
  });

  it('rejects a mistyped option given with a separate value', () => {
    expect(check('init', 'x', '--templte', 'discovery-atlassian')).toMatch(
      /^Unknown option --templte for monoceros init\. Did you mean --template\?/,
    );
  });

  it('names the option without a suggestion when nothing is close', () => {
    expect(check('apply', 'x', '--frobnicate')).toBe(
      "Unknown option --frobnicate for monoceros apply. Run 'monoceros apply --help' to see the options it takes.",
    );
  });

  it('rejects an unknown short option', () => {
    expect(check('apply', 'x', '-q')).toMatch(
      /^Unknown option -q for monoceros apply\./,
    );
  });

  it('accepts declared options, in both value forms', () => {
    expect(check('init', 'x', '--template=discovery-atlassian')).toBeNull();
    expect(check('init', 'x', '--template', 'discovery-atlassian')).toBeNull();
    expect(
      check('init', 'x', '--with-languages', 'node', '--with-languages=go'),
    ).toBeNull();
  });

  it('accepts aliases', () => {
    expect(check('init', 'x', '-y')).toBeNull();
    expect(check('remove', 'x', '-y')).toBeNull();
    expect(check('logs', 'x', '-f')).toBeNull();
  });

  it("accepts citty's camelCase spelling of a declared option", () => {
    expect(check('init', 'x', '--withLanguages=node')).toBeNull();
  });

  it('accepts --no-<flag> for a declared flag and rejects it otherwise', () => {
    expect(check('remove', 'x', '--no-backup')).toBeNull();
    expect(check('remove', 'x', '--no-bakup')).toMatch(
      /^Unknown option --no-bakup for monoceros remove\. Did you mean --no-backup\?/,
    );
  });

  it("lets citty's --help and --version through", () => {
    expect(check('init', 'x', '--help')).toBeNull();
    expect(check('init', '-h')).toBeNull();
    expect(check('--help')).toBeNull();
    expect(check('--version')).toBeNull();
    expect(check('-v')).toBeNull();
  });

  it('leaves free positionals alone', () => {
    expect(check('create-template', 'a', 'b', 'c')).toBeNull();
    expect(check('add-port', 'x', '3000', '8080:80')).toBeNull();
  });

  it('does not mistake a dash-led value of a string option for an option', () => {
    expect(check('__complete', '--line', '--templ', '--point', '7')).toBeNull();
  });

  it('rejects an unknown option before the command name', () => {
    expect(check('--templte=x', 'init', 'x')).toMatch(
      /^Unknown option --templte for monoceros\./,
    );
  });

  it('leaves an unknown command to citty', () => {
    expect(check('inti', 'x', '--templte=y')).toBeNull();
  });

  it('accepts every declared option of every command', () => {
    const subs = main.subCommands as Record<
      string,
      { args?: Record<string, { type?: string; alias?: string | string[] }> }
    >;
    for (const [name, sub] of Object.entries(subs)) {
      for (const [arg, def] of Object.entries(sub.args ?? {})) {
        if (def.type === 'positional') continue;
        const flag = def.type === 'boolean' ? [`--${arg}`] : [`--${arg}=v`];
        expect(check(name, ...flag), `${name} --${arg}`).toBeNull();
      }
    }
  });

  it('accepts every option shell completion offers', async () => {
    // Completion mirrors the citty definitions by hand; a flag it offers
    // that the command does not declare would now stop the command.
    const home = await mkdtemp(path.join(tmpdir(), 'monoceros-unknown-'));
    for (const name of Object.keys(main.subCommands as object)) {
      const line = `monoceros ${name} x -`;
      const offered = await resolveCompletions(line, line.length, {
        monocerosHome: home,
      });
      for (const flag of offered.filter((c) => c.startsWith('-'))) {
        const token = flag.endsWith('=') ? `${flag}v` : flag;
        expect(check(name, 'x', token), `${name} ${flag}`).toBeNull();
      }
    }
  });
});

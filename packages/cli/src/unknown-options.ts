import { parseArgs } from 'node:util';
import type { CommandDef } from 'citty';
import { editDistance } from './util/edit-distance.js';

/**
 * Rejects options a command does not declare.
 *
 * citty parses with `strict: false`: an undeclared option such as the typo
 * `--templte=x` lands as an extra key in `args` that nothing reads, so the
 * command runs as if it had never been given (#174). This check runs once in
 * `bin.ts` before `runMain` and reads the citty `args` definitions, the same
 * definitions citty parses against, so it covers every command without each
 * one opting in.
 *
 * Accepted, because citty accepts them: declared names, their aliases
 * (`-y`), their camelCase / kebab-case spellings, `--no-<name>` negation, and
 * citty's own `--help` / `-h` / `--version` / `-v`. Positionals are never
 * checked (`create-template`, `add-port` and others read `args._` on
 * purpose), and everything after `--` is already gone from argv
 * (`consumeInnerArgsFromProcessArgv`).
 *
 * Returns the error message, or null when every option is known or the
 * command can't be resolved (citty reports an unknown command itself).
 */
export function findUnknownOption(
  argv: readonly string[],
  main: CommandDef,
): string | null {
  const mainName = (main.meta as { name?: string } | undefined)?.name;
  const path = [mainName ?? 'monoceros'];
  let cmd = main;
  let tokens = [...argv];
  for (;;) {
    const subs = cmd.subCommands as Record<string, CommandDef> | undefined;
    if (!subs || Object.keys(subs).length === 0) {
      return checkOptions(tokens, cmd, path);
    }
    const idx = tokens.findIndex((t) => !t.startsWith('-'));
    const name = idx === -1 ? undefined : tokens[idx]!;
    if (name === undefined || !(name in subs)) return null;
    const problem = checkOptions(tokens.slice(0, idx), cmd, path);
    if (problem) return problem;
    cmd = subs[name]!;
    path.push(name);
    tokens = tokens.slice(idx + 1);
  }
}

interface ArgDefLike {
  type?: string;
  alias?: string | string[];
}

const BUILTIN_FLAGS = ['help', 'h', 'version', 'v'];

function checkOptions(
  tokens: readonly string[],
  cmd: CommandDef,
  path: readonly string[],
): string | null {
  const defs = (cmd.args ?? {}) as Record<string, ArgDefLike>;
  const known = new Set(BUILTIN_FLAGS);
  const declared: string[] = [];
  const options: Record<string, { type: 'string' | 'boolean' }> = {};
  for (const [name, def] of Object.entries(defs)) {
    if (def.type === 'positional') continue;
    declared.push(name);
    const type = def.type === 'boolean' ? 'boolean' : 'string';
    const aliases = def.alias === undefined ? [] : [def.alias].flat();
    for (const n of [name, camelCase(name), kebabCase(name), ...aliases]) {
      known.add(n);
      options[n] = { type };
    }
  }

  // citty strips `--no-<name>` before parsing and sets <name> to false.
  const rest: string[] = [];
  for (const t of tokens) {
    if (!t.startsWith('--no-')) {
      rest.push(t);
      continue;
    }
    const name = t.slice(5).split('=')[0]!;
    if (!known.has(name) && !known.has(`no-${name}`)) {
      return message(`--no-${name}`, name, declared, path, '--no-');
    }
  }

  // Declared types matter: a string option consumes its value, so a value
  // that starts with a dash is not mistaken for an option of its own.
  const parsed = parseArgs({
    args: rest,
    options,
    strict: false,
    allowPositionals: true,
    tokens: true,
  });
  for (const t of parsed.tokens ?? []) {
    if (t.kind === 'option' && !known.has(t.name)) {
      return message(t.rawName, t.name, declared, path, '--');
    }
  }
  return null;
}

function message(
  raw: string,
  name: string,
  declared: readonly string[],
  path: readonly string[],
  prefix: string,
): string {
  const command = path.join(' ');
  let text = `Unknown option ${raw} for ${command}.`;
  const close = raw.startsWith('--') ? closest(name, declared) : undefined;
  if (close) text += ` Did you mean ${prefix}${close}?`;
  return `${text} Run '${command} --help' to see the options it takes.`;
}

/** The declared name a typo most likely meant, if one is close enough. */
function closest(
  name: string,
  declared: readonly string[],
): string | undefined {
  let best: string | undefined;
  let bestDistance = Infinity;
  for (const d of declared) {
    const dist = editDistance(name.toLowerCase(), d);
    if (dist < bestDistance) {
      bestDistance = dist;
      best = d;
    }
  }
  // One edit on a short name, two on a longer one; beyond that the
  // suggestion is a guess, not a correction.
  const limit = best !== undefined && best.length <= 4 ? 1 : 2;
  return bestDistance <= limit ? best : undefined;
}

function camelCase(s: string): string {
  return s.replace(/[-_]([a-z])/g, (_, c: string) => c.toUpperCase());
}

function kebabCase(s: string): string {
  return s.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}

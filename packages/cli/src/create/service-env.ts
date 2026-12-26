import { serviceEntryFor } from './catalog.js';

/**
 * The `${VAR}` references a service block carries, each with the value to seed
 * into `<name>.env`: the dev default of the descriptor the block was written
 * from, or blank when it has none (a custom image, a variable the builder
 * added). Every command that brings a service in from a template seeds through
 * this, so a postgres comes up with credentials instead of an empty password.
 *
 * Walking the value tree rather than naming the fields keeps this right when a
 * service gains one. `connectionEnv` templates also carry `${host}` and
 * `${port}`, which apply substitutes per instance and which are not env keys,
 * so they are skipped.
 */
export function serviceEnvSeeds(svc: {
  name: string;
  ref?: string | undefined;
}): Record<string, string> {
  const defaults =
    serviceEntryFor({
      name: svc.name,
      ...(svc.ref !== undefined ? { ref: svc.ref } : {}),
    })?.env ?? {};
  const out: Record<string, string> = {};
  const walk = (node: unknown): void => {
    if (typeof node === 'string') {
      for (const m of node.matchAll(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g)) {
        const name = m[1]!;
        if (name === 'host' || name === 'port') continue;
        out[name] = defaults[name] ?? '';
      }
      return;
    }
    if (node && typeof node === 'object') {
      for (const item of Object.values(node)) walk(item);
    }
  };
  walk(svc);
  return out;
}

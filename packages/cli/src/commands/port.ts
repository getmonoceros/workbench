import { defineCommand } from 'citty';
import { consola } from 'consola';
import { readMachineSettings } from '../config/global.js';
import { httpServices, serviceProxyAlias } from '../config/http-services.js';
import { readConfig } from '../config/io.js';
import { managedRoutes } from '../config/managed-apps.js';
import { containerConfigPath } from '../config/paths.js';
import { portNumber } from '../config/schema.js';
import { catchUpRoutes } from '../devcontainer/bridge-daemon.js';
import { proxyUrlsFor } from '../proxy/dynamic.js';
import {
  describeCollision,
  routeTable,
  targetUrls,
} from '../proxy/project-routes.js';
import { colorsFor } from '../util/format.js';

export interface RunPortListingOptions {
  name: string;
  /** Override the resolved MONOCEROS_HOME (tests inject a tmpdir). */
  monocerosHome?: string;
  /** Where the table is printed. Defaults to process.stdout. */
  out?: NodeJS.WriteStream;
  /** Where the "no address yet" hint goes. Defaults to consola. */
  info?: (message: string) => void;
  /** Where a project whose address is taken is named. Defaults to consola. */
  warn?: (message: string) => void;
}

/**
 * Render every address the proxy gives one container: the ports from the yml,
 * then each project, service and feature process, which get theirs on their
 * own. Pure I/O, no `process.exit`, returns the intended exit code so the CLI
 * wrapper can stay thin.
 *
 *   0 → printed the table or the "no address yet" hint
 *   1 → unrecoverable failure (yml missing, parse error, …)
 */
export async function runPortListing(
  opts: RunPortListingOptions,
): Promise<number> {
  const out = opts.out ?? process.stdout;
  const info = opts.info ?? ((m) => consola.info(m));
  const warn = opts.warn ?? ((m) => consola.warn(m));

  const parsed = await readConfig(
    containerConfigPath(opts.name, opts.monocerosHome),
  );
  const ports = (parsed.config.routing?.ports ?? []).map(portNumber);
  const { hostPort } = await readMachineSettings({
    ...(opts.monocerosHome ? { monocerosHome: opts.monocerosHome } : {}),
    notify: info,
  });
  const portSuffix = hostPort === 80 ? '' : `:${hostPort}`;
  const urlOf = (host: string) => `http://${host}.localhost${portSuffix}`;
  const rows: Array<{ port: number; url: string; tag: string }> = [];

  // The first port doubles as the default `<name>.localhost` route.
  // Emit that as an explicit extra row so the builder sees both URLs
  // alongside the explicit port mapping for the first entry.
  if (ports.length > 0) {
    rows.push({ port: ports[0]!, url: urlOf(opts.name), tag: 'default' });
    for (const u of proxyUrlsFor(opts.name, ports, hostPort)) {
      rows.push({ port: u.port, url: u.url, tag: '' });
    }
  }

  const { projects, collisions } = await routeTable(
    opts.name,
    opts.monocerosHome,
  );
  for (const r of projects) {
    for (const port of r.ports) {
      const urls = targetUrls(opts.name, r.project, port, {
        projects,
        ports: [],
        hostPort,
      });
      for (const url of urls) rows.push({ port, url, tag: r.project });
    }
  }
  for (const s of httpServices(parsed.config.services)) {
    const url = urlOf(serviceProxyAlias(opts.name, s.name));
    rows.push({ port: s.port, url, tag: s.name });
  }
  for (const m of await managedRoutes(opts.name, opts.monocerosHome)) {
    rows.push({
      port: m.port,
      url: urlOf(`${opts.name}-${m.app}`),
      tag: m.app,
    });
  }

  for (const c of collisions) warn(describeCollision(opts.name, c));
  if (rows.length === 0) {
    if (collisions.length === 0) {
      info(
        `Nothing in ${opts.name} has an address yet. A project gets one on its own once projects/<app>/.monoceros/launch.json names a port. For a server without that file, run \`monoceros add-port ${opts.name} <port>\`.`,
      );
    }
    return 0;
  }

  const isTty = out.isTTY ?? false;
  const fmt = colorsFor(out);

  if (!isTty) {
    for (const r of rows) {
      out.write(`${r.port}\t${r.url}\t${r.tag}\n`);
    }
    return 0;
  }

  // TTY: aligned three-column table, port cyan, url default, tag dim.
  const portWidth = Math.max(...rows.map((r) => String(r.port).length));
  const urlWidth = Math.max(...rows.map((r) => r.url.length));
  const gutter = 2;
  for (const r of rows) {
    const portStr = String(r.port).padStart(portWidth);
    const urlPad = ' '.repeat(urlWidth - r.url.length + gutter);
    const tag = r.tag ? fmt.dim(`(${r.tag})`) : '';
    out.write(`  ${fmt.cyan(portStr)}  →  ${r.url}${urlPad}${tag}\n`);
  }
  return 0;
}

export const portCommand = defineCommand({
  meta: {
    name: 'port',
    group: 'discovery',
    description:
      'List every address a container answers on, from the ports in its yml to the ones its projects and services get on their own. The host port comes from `MONOCEROS_HOST_PORT` in monoceros-config.env (default 80). When piped, drops formatting and emits `port<TAB>url<TAB>tag` per line for grep/awk consumption.',
  },
  args: {
    name: {
      type: 'positional',
      description:
        'Container name (yml in $MONOCEROS_HOME/container-configs/).',
      required: true,
    },
  },
  async run({ args }) {
    try {
      // Routes created since the last sync (#155) and a missing proxy, as
      // `status` does.
      const proxyProblem = await catchUpRoutes(args.name);
      if (proxyProblem)
        consola.warn(`${proxyProblem.what} ${proxyProblem.fix}`);
      const code = await runPortListing({ name: args.name });
      process.exit(code);
    } catch (err) {
      consola.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    }
  },
});

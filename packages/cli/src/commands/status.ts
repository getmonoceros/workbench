import { defineCommand } from 'citty';
import {
  gatherStatus,
  renderApp,
  renderProxyProblem,
  renderService,
  renderStatus,
  statusJson,
} from '../status/index.js';
import { colorsFor } from '../util/format.js';
import { dispatch } from './_dispatch.js';
import { catchUpRoutes } from '../devcontainer/bridge-daemon.js';

export const statusCommand = defineCommand({
  meta: {
    name: 'status',
    group: 'run',
    description:
      'Show the dev-container at a glance: container, services and apps (up/down), the processes Monoceros manages for a feature, what each feature reports, the ports it routes, and what the yml built in. With an <app> (or a service name), narrow to just that.',
  },
  args: {
    name: {
      type: 'positional',
      description:
        'Container name (yml in $MONOCEROS_HOME/container-configs/).',
      required: true,
    },
    app: {
      type: 'positional',
      description:
        'Narrow to one app (a path under projects/ with .monoceros/launch.json) or one compose service (e.g. postgres). Omit for the whole stack.',
      required: false,
    },
    json: {
      type: 'boolean',
      description:
        'Print the effective memory and CPU limit of every container as JSON, also before the first apply. For a host that decides whether a workbench still fits.',
    },
  },
  run({ args }) {
    const filter = typeof args.app === 'string' ? args.app : undefined;
    return dispatch(async () => {
      if (args.json && filter) {
        throw new Error(
          '--json covers the whole workbench. Drop the app or service name.',
        );
      }
      // Routes and feature processes created since the last sync (#155), and
      // the proxy when it is gone.
      const proxyProblem = await catchUpRoutes(args.name);
      const model = await gatherStatus(args.name);
      if (args.json) {
        process.stdout.write(`${JSON.stringify(statusJson(model), null, 2)}\n`);
        return 0;
      }
      // status output is a report → stdout, so colours drop out when piped.
      const p = colorsFor(process.stdout);
      let block: string;
      if (filter) {
        // Dispatch like `logs <name> [<app>]`: an app the launch config knows
        // → its targets; otherwise a compose service; otherwise an error.
        const isApp = model.apps.some((a) => a.app === filter);
        block = isApp
          ? renderApp(model, filter, p)
          : renderService(model, filter, p);
      } else {
        block = renderStatus(model, p);
      }
      if (proxyProblem) block += `\n\n${renderProxyProblem(proxyProblem, p)}`;
      process.stdout.write(`\n${block}\n`);
      return 0;
    });
  },
});

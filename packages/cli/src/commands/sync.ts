import { defineCommand } from 'citty';
import { consola } from 'consola';
import { runSync, SyncAbortedError } from '../sync/index.js';

export const syncCommand = defineCommand({
  meta: {
    name: 'sync',
    group: 'edit',
    description:
      "Bring an existing workbench's yml to the state of a template, attribute by attribute. A component the template has and the yml lacks is added; a component the yml has and the template doesn't is left alone (no removal); an attribute both set differently (a changed option, an edited service env var) is a conflict you resolve. The template name is optional: leave it out to use the one the workbench recorded (from `init --template` or an earlier sync). Then run `monoceros apply <name>`.",
  },
  args: {
    name: {
      type: 'positional',
      description:
        'Container name (yml in $MONOCEROS_HOME/container-configs/).',
      required: true,
    },
    template: {
      type: 'positional',
      description:
        "Workbench-template name to bring the yml to (same templates as `monoceros init --template`). Optional: left out, the template recorded in the yml is used; given, it is used and recorded as the workbench's template for next time.",
      required: false,
    },
    prefer: {
      type: 'string',
      description:
        "Resolve every conflict the same way without asking: 'mine' keeps the yml's value, 'template' takes the template's.",
    },
    yes: {
      type: 'boolean',
      alias: 'y',
      description:
        'Never prompt. Additions are applied; without --prefer, conflicts abort instead of being resolved silently.',
    },
  },
  async run({ args }) {
    try {
      const prefer = args.prefer;
      if (prefer !== undefined && prefer !== 'mine' && prefer !== 'template') {
        throw new Error(
          `Invalid --prefer value ${JSON.stringify(prefer)}. Use 'mine' or 'template'.`,
        );
      }
      await runSync({
        name: args.name,
        ...(args.template ? { template: args.template } : {}),
        ...(prefer ? { prefer } : {}),
        ...(args.yes ? { yes: true } : {}),
      });
      process.exit(0);
    } catch (err) {
      if (err instanceof SyncAbortedError) {
        consola.info(`Sync cancelled. ${args.name} is unchanged.`);
        process.exit(130);
      }
      consola.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    }
  },
});

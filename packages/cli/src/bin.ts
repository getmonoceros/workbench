#!/usr/bin/env node
import { runMain } from 'citty';
import { consola } from 'consola';
import { migrateOnStartup } from './config/global-yml-migration.js';
import { bootstrapDockerGroup } from './devcontainer/docker-group-bootstrap.js';
import { maybeRenderHelp } from './help.js';
import { consumeInnerArgsFromProcessArgv } from './inner-args.js';
import { main } from './main.js';
import { findUnknownOption } from './unknown-options.js';
import { scheduleUpdateNotice } from './update/notifier.js';
import { CLI_VERSION } from './version.js';

// On Linux: transparently re-exec under the docker group if the
// current shell hasn't loaded it yet (typical after a fresh
// `usermod -aG docker $USER` until the GNOME/KDE session is logged
// out + back in). See docker-group-bootstrap.ts for the rationale.
// No-op on macOS/Windows and when docker access already works.
//
// Runs BEFORE argv munging / help / runMain because if a re-exec
// fires, we want the child process to receive the original argv
// verbatim — let consumeInnerArgsFromProcessArgv / citty / help do
// their work in the re-exec'd process, not in the about-to-die
// parent.
bootstrapDockerGroup();

// Turn off consola's per-line timestamp. Its fancy reporter right-aligns the
// time when the message fits the terminal, but silently falls back to a
// `[time]` prefix on lines too long to fit — so a single command can mix both
// formats and the leading icons stop lining up (worst on long lines like the
// env-seeding hint). The time is noise for a CLI; dropping it makes every line
// render as `icon message`, aligned regardless of length.
consola.options.formatOptions.date = false;

// Pull everything after `--` out of argv before citty starts parsing.
// Otherwise citty's eager --help/--version handling shadows the inner
// command (e.g. `monoceros run -- foo --help` would show monoceros run's
// own help, not foo's).
consumeInnerArgsFromProcessArgv();

async function entry(): Promise<void> {
  // Self-update notice (ADR-less, best-effort): reads a cached latest
  // version and, if newer, prints a one-line update hint at exit; refreshes
  // the cache via a detached background process when stale. Never blocks,
  // never throws. See update/notifier.ts for the skip rules.
  scheduleUpdateNotice({
    currentVersion: CLI_VERSION,
    commandName: process.argv.slice(2).find((a) => !a.startsWith('-')),
  });

  // Move a legacy monoceros-config.yml into the env before any command reads
  // anything (ADR 0061). Usually the install script already did it; this is
  // for an update that went another way. Skips completion, internal commands
  // and --help / --version.
  await migrateOnStartup(process.argv.slice(2), (m) => consola.warn(m));

  // We render `--help` ourselves so the USAGE line shows positional
  // arguments *before* `[OPTIONS]`, matching the
  // `monoceros <command> <containername> [<args> …]` convention. Citty's
  // built-in renderer puts `[OPTIONS]` first which is the opposite. When
  // help was rendered, exit before handing off to citty so its own help
  // doesn't double up.
  if (await maybeRenderHelp(process.argv.slice(2), main)) {
    return;
  }
  // citty silently ignores options a command does not declare, so a typo
  // like `--templte` would run the command without it (#174).
  const unknownOption = findUnknownOption(process.argv.slice(2), main);
  if (unknownOption) {
    consola.error(unknownOption);
    process.exit(1);
  }
  await runMain(main);
}

entry().catch((err: unknown) => {
  // runMain handles its own errors; this catch is a safety net for the
  // help path.
  console.error(
    err instanceof Error ? (err.stack ?? err.message) : String(err),
  );
  process.exit(1);
});

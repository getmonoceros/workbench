import { spawn } from 'node:child_process';
import { createConsola } from 'consola';
import {
  existsSync,
  mkdirSync,
  promises as fsp,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import {
  relayClipboardFile,
  relayDir,
  relayUrlFile,
  watchRelayUrl,
} from './browser-bridge.js';
import { watchClipboard, watchPasteRequests } from './clipboard-bridge.js';
import { spawnDevcontainer, type DevcontainerSpawn } from './cli.js';
import { isWorkspaceRunning, spawnDocker, type DockerExec } from './compose.js';
import { readConfig } from '../config/io.js';
import { containerConfigPath, containerDir } from '../config/paths.js';
import { runtimeSupportsBrowserBridge } from '../create/catalog.js';
import {
  ProxyUnavailableError,
  syncRoutes,
  watchRoutes,
  type ProxyProblem,
} from '../proxy/route-sync.js';

/**
 * Host-side browser-bridge daemon (ADR 0022 follow-up).
 *
 * The per-session bridge (`startBrowserBridge`, wired into `monoceros
 * run`/`shell`) only relays browser-opens while that interactive command
 * runs. Sessions Monoceros does NOT spawn — an IDE / desktop-app SSH attach,
 * a Dev-Containers terminal — never get it, so a tool inside that opens a URL
 * has nowhere to send it. This daemon closes that gap: a detached host process
 * runs the SAME relay watcher (`watchRelayUrl`) for the container's whole
 * lifetime, so the always-on relay `xdg-open` shipped in the runtime image
 * (>= 1.3.3, on PATH + `$BROWSER`) reaches the host browser from any session.
 * It carries the clipboard relay (ADR 0041) on the same terms: the runtime's
 * `xclip`/`xsel`/`wl-copy`/`pbcopy` shims (>= 1.7.0) reach the host clipboard
 * from any session, attach sessions included. And it keeps the routes current
 * (#155): it watches the places a project is looked for and runs `syncRoutes`
 * when they change, so a new launch config gets its route and a feature its
 * process for what appeared there (ADR 0074) without an `apply`.
 *
 * Lifecycle: spawned detached by `apply`/`start` once the container is up,
 * self-exits when the container stops (it polls `isWorkspaceRunning`), and is
 * SIGTERM'd by `remove`. A pid file under the relay dir makes the spawn
 * idempotent and gives `remove` a handle to stop it.
 */

/** PID file for a container's bridge daemon, under its relay dir. */
export function bridgePidFile(root: string): string {
  return path.join(relayDir(root), 'daemon.pid');
}

/** Whether a process with this pid is currently alive (signal-0 probe). */
function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** The live bridge-daemon pid for this container, or null when none runs. */
export function runningBridgePid(root: string): number | null {
  const file = bridgePidFile(root);
  if (!existsSync(file)) return null;
  let pid = NaN;
  try {
    pid = Number(readFileSync(file, 'utf8').trim());
  } catch {
    return null;
  }
  return Number.isInteger(pid) && pid > 0 && pidAlive(pid) ? pid : null;
}

/**
 * Fire-and-forget the detached bridge daemon for a container root.
 * Idempotent — a no-op when one is already alive. Best-effort: any failure is
 * swallowed, since an absent bridge only degrades browser-open and must never
 * break `apply`/`start`.
 */
export function spawnBridgeDaemon(root: string): void {
  try {
    if (runningBridgePid(root) !== null) return;
    const self = process.argv[1];
    if (!self) return;
    mkdirSync(relayDir(root), { recursive: true });
    // Propagate process.execArgv so the detached worker runs under the same
    // loader as the foreground CLI. In production this is empty (plain `node
    // dist/bin.js`). In dev the CLI runs via tsx (`tsx src/bin.ts`), where
    // execArgv carries the tsx require/import flags — without them, `node
    // <self> __bridge` on the .ts entry crashes on the first .js→.ts import
    // and the bridge never starts.
    const child = spawn(
      process.execPath,
      [...process.execArgv, self, '__bridge', root],
      {
        detached: true,
        stdio: 'ignore',
      },
    );
    // Record the pid immediately so a near-simultaneous second spawn sees a
    // live daemon (the worker re-writes the same pid on startup). unref so the
    // foreground command can exit without waiting on the daemon.
    if (typeof child.pid === 'number') {
      try {
        writeFileSync(bridgePidFile(root), String(child.pid));
      } catch {
        /* best effort */
      }
    }
    child.unref();
  } catch {
    /* best effort */
  }
}

/** Stop a container's bridge daemon (SIGTERM) and drop its pid file. */
export async function stopBridgeDaemon(root: string): Promise<void> {
  const pid = runningBridgePid(root);
  if (pid !== null) {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      /* already gone */
    }
  }
  await fsp.rm(bridgePidFile(root), { force: true });
}

/**
 * The daemon worker (run by the hidden `__bridge` command). Watches the relay
 * url-file for the container at `root` and opens each URL on the host, until
 * the container stops or the process is signalled. Cleans up its pid file on
 * exit. Resolves when the watch loop ends.
 */
export async function runBridgeDaemon(opts: {
  root: string;
  spawn?: DevcontainerSpawn;
  dockerExec?: DockerExec;
  /** Container-running poll interval (ms). Default 5000; tests shorten it. */
  lifecheckMs?: number;
  /** Clipboard sink; defaults to the real host clipboard. Tests inject one. */
  writeClipboard?: (text: string) => void;
  /** Clipboard source for pastes; defaults to the real one. Tests inject one. */
  readClipboard?: (target: string) => Buffer | null;
  /** Route sync on a workspace change; defaults to `syncRoutes`. */
  syncRoutes?: () => Promise<unknown>;
}): Promise<void> {
  const { root } = opts;
  const dockerExec = opts.dockerExec ?? spawnDocker;
  const lifecheckMs = opts.lifecheckMs ?? 5000;

  await fsp.mkdir(relayDir(root), { recursive: true });
  // Drop any leftover URL from a previous session BEFORE watching - otherwise
  // the daemon would open a stale URL in the host browser the moment it starts
  // (e.g. right after `apply`/`upgrade`). Only URLs written while we watch
  // should open. Mirrors what the per-session bridge does on startup.
  await fsp.rm(relayUrlFile(root), { force: true });
  // Same for a leftover clipboard payload: nobody wants a copy from the last
  // session landing on the host clipboard when the daemon comes up.
  await fsp.rm(relayClipboardFile(root), { force: true });
  // And for paste traffic: a request nobody answered, or a response nobody
  // collected, belongs to a shim that is long gone. Left in place, a stale
  // response would be handed to the next paste as if it were fresh.
  for (const entry of await fsp.readdir(relayDir(root)).catch(() => [])) {
    if (entry.startsWith('paste-req.') || entry.startsWith('paste-res.')) {
      await fsp.rm(path.join(relayDir(root), entry), { force: true });
    }
  }
  await fsp.writeFile(bridgePidFile(root), String(process.pid));

  const watcher = watchRelayUrl({
    urlFile: relayUrlFile(root),
    root,
    spawn: opts.spawn ?? spawnDevcontainer,
  });
  const clipboard = watchClipboard({
    clipboardFile: relayClipboardFile(root),
    ...(opts.writeClipboard ? { write: opts.writeClipboard } : {}),
  });
  const paste = watchPasteRequests({
    relayDir: relayDir(root),
    ...(opts.readClipboard ? { read: opts.readClipboard } : {}),
  });
  // The root is `<home>/container/<name>`.
  const name = path.basename(root);
  const home = path.dirname(path.dirname(root));
  const routes = watchRoutes({
    name,
    home,
    sync:
      opts.syncRoutes ??
      (() =>
        syncRoutes({ name, home }).catch((err: unknown) => {
          // A busy host port stays busy: retrying on every tick would only
          // spawn docker once a second. The next command tries again.
          if (!(err instanceof ProxyUnavailableError)) throw err;
        })),
  });

  await new Promise<void>((resolve) => {
    let done = false;
    const finish = (): void => {
      if (done) return;
      done = true;
      resolve();
    };
    const lifecheck = setInterval(() => {
      void isWorkspaceRunning(root, dockerExec)
        .then((up) => {
          if (!up) {
            clearInterval(lifecheck);
            finish();
          }
        })
        .catch(() => {
          /* transient docker hiccup — keep watching */
        });
    }, lifecheckMs);
    const onSignal = (): void => {
      clearInterval(lifecheck);
      finish();
    };
    process.once('SIGTERM', onSignal);
    process.once('SIGINT', onSignal);
  });

  watcher.dispose();
  clipboard.dispose();
  paste.dispose();
  routes.dispose();
  await fsp.rm(bridgePidFile(root), { force: true });
}

/**
 * Catch up after a restart without the CLI (#155): Docker brings the container
 * back on its own, but nothing starts the daemon then, so a project created in
 * that window has no route yet. `status`, `check`, `shell`, `open`, `run` and
 * `port` call this: one sync, which also brings a missing proxy back, then the
 * daemon if it is not running. Idempotent and best-effort; it never fails the
 * command it runs in. Returns why the proxy is down when it could not be
 * started, for the commands that report on addresses.
 */
export async function catchUpRoutes(
  name: string,
  opts: { home?: string; sync?: typeof syncRoutes } = {},
): Promise<ProxyProblem | undefined> {
  const { home } = opts;
  let problem: ProxyProblem | undefined;
  try {
    const root = containerDir(name, home);
    if (!existsSync(root)) return;
    try {
      await (opts.sync ?? syncRoutes)({
        name,
        ...(home ? { home } : {}),
        // On stderr: the stdout of `run`, `port` and `status --json` is data.
        onProxyStarted: (m) =>
          createConsola({ stdout: process.stderr }).info(m),
      });
    } catch (err) {
      if (!(err instanceof ProxyUnavailableError)) throw err;
      problem = err.problem;
    }
    if (runningBridgePid(root) !== null) return problem;
    const parsed = await readConfig(containerConfigPath(name, home));
    if (!runtimeSupportsBrowserBridge(parsed.config.runtimeVersion))
      return problem;
    if (!(await isWorkspaceRunning(root))) return problem;
    spawnBridgeDaemon(root);
  } catch {
    /* best effort */
  }
  return problem;
}

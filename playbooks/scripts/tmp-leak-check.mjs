// Run a command with a private, empty temp folder and report what it leaves behind.
//
// Usage:
//   node tmp-leak-check.mjs -- <command> [args...]
//
// The helper creates a fresh empty folder, runs the command with TMPDIR, TMP and TEMP set to it,
// lists what is left in that folder when the command ends, removes that folder (and only that
// folder, the one it created), and prints one line on stdout: { "leaked": ["name", ...] }.
// The command's own stdout goes to the helper's stderr, so stdout holds nothing but that line.
//
// Exit code: the command's own code when it is non-zero (128 plus the signal number when a signal
// ended it, 127 when it could not be started), else 1 when anything leaked, else 0. Exit 2 for a
// usage error. Exit 70 when the helper itself failed (it could not create, list or remove its
// private folder): the line on stdout then also carries an "error" field, and 70 wins over the
// command's own code because the leak list cannot be trusted. When something leaked, one line on
// stderr, "tmp-leak-check: left behind: a, b", names it too.
//
// A private folder, not a before/after count of the shared TMPDIR, because other sessions run the
// same suites on the same machine at the same time.
//
// Limits: SIGINT, SIGTERM and SIGHUP sent to the helper are forwarded to the command and the
// folder is still removed, but SIGKILL of the helper itself (for example a manual kill -9) cannot be
// handled. A step timeout in prove-recipe.py sends SIGTERM to the step's process group first and SIGKILL
// after a grace period, so the helper can forward the SIGTERM and remove its folder. A grandchild
// that outlives the command can also still write into the private folder while the helper lists and removes it.
// Exit 70 can leave the private folder behind when its removal is what failed. Ctrl-C from a terminal
// reaches the command twice: once through the process group and once through the helper's forwarding.
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { constants, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export class UsageError extends Error {}

const FORWARDED = ['SIGINT', 'SIGTERM', 'SIGHUP'];

// The command is everything after the first `--`. Anything before it is a usage error.
export function parseArgs(argv) {
  const at = argv.indexOf('--');
  if (at !== 0) throw new UsageError('usage: tmp-leak-check.mjs -- <command> [args...]');
  const command = argv.slice(1);
  if (command.length === 0) throw new UsageError('no command after `--`');
  return command;
}

export const EXIT_INTERNAL_ERROR = 70;

export function exitCodeFor({ code, signal, leaked, spawnFailed, error }) {
  if (error) return EXIT_INTERNAL_ERROR;
  if (spawnFailed) return 127;
  if (signal) return 128 + (constants.signals[signal] ?? 0);
  if (code) return code;
  return leaked.length > 0 ? 1 : 0;
}

// `state.child` is set once the command is running.
function runCommand(command, privateDir, state) {
  return new Promise((resolve) => {
    const env = { ...process.env, TMPDIR: privateDir, TMP: privateDir, TEMP: privateDir };
    // stdout of the command goes to our stderr, so our stdout is only the result line.
    const child = spawn(command[0], command.slice(1), { env, stdio: ['inherit', 2, 'inherit'] });
    state.child = child;
    child.on('error', (err) => {
      process.stderr.write(`tmp-leak-check: cannot start ${command[0]}: ${err.message}\n`);
      resolve({ spawnFailed: true });
    });
    child.on('close', (code, signal) => resolve({ code, signal }));
  });
}

// The first names, then a count. The recipe keeps only the tail of stdout plus stderr (4000
// characters), so a long list on this line would push its own prefix out. The JSON line has them all.
const NAMES_SHOWN = 20;
// A name can hold a newline or an escape sequence; show control characters as \xNN.
const escapeName = (name) => name.replace(/[\x00-\x1f\x7f]/g, (c) => `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}`);
export function summarize(leaked) {
  const shown = leaked.slice(0, NAMES_SHOWN).map(escapeName).join(', ');
  return leaked.length > NAMES_SHOWN ? `${shown}, and ${leaked.length - NAMES_SHOWN} more` : shown;
}

export async function main(argv) {
  let command;
  try {
    command = parseArgs(argv);
  } catch (err) {
    if (!(err instanceof UsageError)) throw err;
    process.stderr.write(`${err.message}\n`);
    return 2;
  }
  // The handlers stay installed until cleanup has finished, so a signal that arrives after the
  // command exited cannot kill the helper in the middle of removing the private folder.
  const state = { child: null };
  const onSignal = (signal) => {
    const { child } = state;
    if (child && child.exitCode === null && child.signalCode === null) child.kill(signal);
  };
  for (const s of FORWARDED) process.on(s, onSignal);
  try {
    let privateDir;
    let leaked = [];
    let result = {};
    let error = null;
    try {
      privateDir = mkdtempSync(join(tmpdir(), 'tmp-leak-check-'));
      result = await runCommand(command, privateDir, state);
      leaked = readdirSync(privateDir).sort();
    } catch (err) {
      error = err.message;
    }
    if (privateDir) {
      try {
        rmSync(privateDir, { recursive: true, force: true });
      } catch (err) {
        error ??= `cannot remove ${privateDir}: ${err.message}`;
      }
    }
    if (error) {
      process.stderr.write(`tmp-leak-check: internal error: ${error}\n`);
      process.stdout.write(`{ "leaked": ${JSON.stringify(leaked)}, "error": ${JSON.stringify(error)} }\n`);
      return exitCodeFor({ error });
    }
    if (leaked.length > 0) process.stderr.write(`tmp-leak-check: left behind: ${summarize(leaked)}\n`);
    process.stdout.write(`{ "leaked": ${JSON.stringify(leaked)} }\n`);
    return exitCodeFor({ ...result, leaked });
  } finally {
    for (const s of FORWARDED) process.off(s, onSignal);
  }
}

// Whether this file is the entry point. argv[1] may reach it through a symlink, and under
// --preserve-symlinks-main import.meta.url keeps the symlink path too, so both sides are resolved.
// Fail closed: when argv[1] cannot be resolved (for example `node - < file`), this file is the
// entry point. The failure to avoid is the opposite one: running nothing and exiting 0.
function isEntryPoint() {
  if (process.argv.length < 2) return false;
  let entry;
  try {
    entry = realpathSync(process.argv[1]);
  } catch {
    return true;
  }
  return realpathSync(fileURLToPath(import.meta.url)) === entry;
}

if (isEntryPoint()) {
  // Set the exit code and let the event loop drain. process.exit() right after a write to a pipe
  // cuts the result line at the pipe buffer (64 KiB) when the reader is slow.
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (err) => {
    process.stderr.write(`tmp-leak-check: ${err.stack ?? err}\n`);
    process.exitCode = 1;
  });
}

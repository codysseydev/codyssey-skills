// Runs a script of this skill in a process of its own, with a temporary folder that is removed when it ends, also when
// a signal ends it. `prove` cannot do that for itself: its main thread sees no signal while npm or php runs, and it does
// not know the processes its workers started.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { constants, tmpdir } from 'node:os';
import path from 'node:path';

const MARK = 'KANON_COMPILE_SCRATCH_RUN';
const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];

// The child leads a process group, so its tools end with it. All it writes to is the folder that goes away or a file it
// would have left half written by any other end too, so nothing needs a chance to clean up.
function endGroup(pid) {
  try {
    process.kill(-pid, 'SIGKILL');
  } catch (error) {
    if (error.code !== 'ESRCH' && error.code !== 'EPERM') throw error; // EPERM: macOS, only ended processes are left
  }
}

// True in the child. Also ends the group when the parent is gone, which SIGKILL of the parent causes. The main thread
// notices that between two tools only, so an npm install or a `php -l` that it waits for ends first.
export function inScratchRun() {
  if (process.env[MARK] === undefined) return false;
  delete process.env[MARK];
  process.on('disconnect', () => endGroup(process.pid));
  process.channel?.unref();
  return true;
}

// Resolves with the exit code of `node <args>`. After a signal to this process it does not: the folder is removed and
// the same signal then ends this process, so the caller sees what it would have seen.
export async function scratchRun(args) {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-compile-prove-'));
  let child;
  let stopped;
  const stop = (signal) => {
    stopped ??= signal;
    if (child?.pid !== undefined) endGroup(child.pid);
  };
  for (const signal of SIGNALS) process.on(signal, stop);
  try {
    child = spawn(process.execPath, args, {
      detached: true, stdio: ['ignore', 'inherit', 'inherit', 'ipc'], env: { ...process.env, TMPDIR: dir, TMP: dir, TEMP: dir, [MARK]: '1' },
    });
    const [code, signal] = await new Promise((resolve, reject) => {
      child.on('error', reject);
      child.on('exit', (...end) => resolve(end));
    });
    endGroup(child.pid); // a tool of a worker that was ended can still run
    return code ?? 128 + constants.signals[signal];
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    for (const signal of SIGNALS) process.off(signal, stop);
    if (stopped !== undefined) process.kill(process.pid, stopped);
  }
}

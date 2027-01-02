// One worker thread of `compile.mjs prove`: it proves the check it is sent and answers with the result.
import { parentPort, workerData } from 'node:worker_threads';
import { proofWorker } from './compile.mjs';
import { rememberLinted } from './shared.mjs';

rememberLinted(workerData.lint);
const proveOne = proofWorker(workerData.root, workerData.oxlintDir, workerData.nodeDir);
parentPort.on('message', (task) => parentPort.postMessage({ key: task.key, result: proveOne(task) }));

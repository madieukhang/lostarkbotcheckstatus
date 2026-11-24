import { spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const rawArgs = process.argv.slice(2);
const targets = rawArgs.length > 0 ? rawArgs : ['test'];

const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
let child = null;

const forwardSignal = (signal) => {
  if (child && !child.killed) {
    child.kill(signal);
  }
};
process.on('SIGINT', forwardSignal);
process.on('SIGTERM', forwardSignal);

let exitCode = 1;
try {
  child = spawn(process.execPath, ['--test', ...targets], {
    cwd: ROOT_DIR,
    stdio: 'inherit',
    env: {
      ...process.env,
      LOALOGS_SHARED_MONGO_URI: mongo.getUri(),
    },
  });

  exitCode = await new Promise((resolveExit, rejectExit) => {
    child.on('error', rejectExit);
    child.on('close', (code, signal) => {
      if (signal) resolveExit(1);
      else resolveExit(code ?? 1);
    });
  });
} finally {
  process.off('SIGINT', forwardSignal);
  process.off('SIGTERM', forwardSignal);
  await mongo.stop();
}

process.exit(exitCode);

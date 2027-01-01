/**
 * scripts/run-tests.mjs
 * Shared-Mongo + sharded parallel test runner for LostArk_LoaLogs.
 *
 * Boots one shared MongoMemoryReplSet for integration tests and runs pure unit
 * test files in a small pool of `--test-isolation=none` Node workers to avoid
 * paying hundreds of cold ESM startups, while keeping any file that mutates
 * process-wide state (custom env vars, prototypes, globals, Mongo connections,
 * jsdom, HTTP servers, process hooks, or fake timers) in its own isolated
 * `node --test <file>` process.
 *
 * Passing any CLI argument (file paths, flags) or `TEST_ISOLATION=process`
 * delegates straight to `node --test` unchanged.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TEST_DIR = resolve(ROOT_DIR, 'test');
const rawArgs = process.argv.slice(2);

// Any test file matching one of these patterns runs in its own Node process.
const ISOLATE_PATTERNS = Object.freeze([
  /require\.cache/,
  /mock\.module\s*\(/,
  /\.prototype\b/,
  /process\.env\.(?!(?:DISCORD_TOKEN|CHANNEL_ID|MONGODB_URI)\b)[A-Z0-9_]+\s*=/,
  /mongodb-memory-server|helpers\/mongo|mongoose\.connect|mongoose\.connection|mock\.method\(\s*mongoose/,
  /globalThis\.[A-Za-z_$][\w$]*\s*=|global\.[A-Za-z_$][\w$]*\s*=|mock\.method\(\s*globalThis/,
  /setGlobalDispatcher|jsdom/,
  /http\.createServer/,
  /process\.on\(|process\.exit/,
  /t\.mock\.timers/,
]);

function parseWorkerCount() {
  const raw = Number(process.env.TEST_WORKERS);
  if (Number.isInteger(raw) && raw >= 1) return raw;
  return Math.max(2, os.availableParallelism());
}

function classifyTestFiles() {
  const entries = fs.readdirSync(TEST_DIR)
    .filter((name) => name.endsWith('.test.js'))
    .sort()
    .map((name) => {
      const rel = path.join('test', name);
      const abs = path.join(TEST_DIR, name);
      const source = fs.readFileSync(abs, 'utf8');
      return {
        rel,
        size: source.length,
        isolated: ISOLATE_PATTERNS.some((pattern) => pattern.test(source)),
      };
    });

  const isolated = entries
    .filter((entry) => entry.isolated)
    .sort((a, b) => b.size - a.size)
    .map((entry) => entry.rel);
  const shared = entries
    .filter((entry) => !entry.isolated)
    .sort((a, b) => b.size - a.size)
    .map((entry) => entry.rel);

  return { isolated, shared };
}

function parseSummaryCounts(output) {
  const read = (label) => {
    const match = new RegExp(`(?:ℹ|#) ${label} (\\d+)`).exec(output);
    return match ? Number(match[1]) : 0;
  };
  return {
    tests: read('tests'),
    pass: read('pass'),
    fail: read('fail'),
    cancelled: read('cancelled'),
    skipped: read('skipped'),
    todo: read('todo'),
  };
}

const startedAt = Date.now();
const usePassthrough = rawArgs.length > 0 || process.env.TEST_ISOLATION === 'process';
const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
const activeChildren = new Set();
let aborted = false;

const forwardSignal = (signal) => {
  aborted = true;
  for (const child of activeChildren) {
    if (!child.killed) child.kill(signal);
  }
};
process.on('SIGINT', forwardSignal);
process.on('SIGTERM', forwardSignal);

let exitCode = 1;
try {
  const sharedEnv = {
    ...process.env,
    LOALOGS_SHARED_MONGO_URI: mongo.getUri(),
  };

  if (usePassthrough) {
    const targets = rawArgs.length > 0 ? rawArgs : ['test'];
    const child = spawn(process.execPath, ['--test', ...targets], {
      cwd: ROOT_DIR,
      stdio: 'inherit',
      env: sharedEnv,
    });
    activeChildren.add(child);
    exitCode = await new Promise((resolveExit, rejectExit) => {
      child.on('error', rejectExit);
      child.on('close', (code, signal) => {
        activeChildren.delete(child);
        resolveExit(signal ? 1 : (code ?? 1));
      });
    });
  } else {
    const workers = parseWorkerCount();
    const { isolated, shared } = classifyTestFiles();
    const shardCount = shared.length === 0
      ? 0
      : Math.min(workers, Math.max(1, Math.ceil(shared.length / 15)));
    const shards = Array.from({ length: shardCount }, () => []);
    shared.forEach((file, index) => {
      shards[index % shardCount].push(file);
    });

    const jobs = [
      ...shards.map((files, index) => ({
        label: `shard-${index + 1} (${files.length} files)`,
        args: ['--test', '--test-reporter=spec', '--test-isolation=none', ...files],
      })),
      ...isolated.map((file) => ({
        label: path.basename(file),
        args: ['--test', '--test-reporter=spec', file],
      })),
    ];

    const runnerEnv = {
      ...sharedEnv,
      DISCORD_TOKEN: process.env.DISCORD_TOKEN || 'test',
      CHANNEL_ID: process.env.CHANNEL_ID || 'test',
      MONGODB_URI: process.env.MONGODB_URI || 'mongodb://localhost:27017/test',
    };

    const totals = { tests: 0, pass: 0, fail: 0, cancelled: 0, skipped: 0, todo: 0 };
    const failures = [];
    let cursor = 0;

    const runJob = (job) => new Promise((resolveJob) => {
      const child = spawn(process.execPath, job.args, {
        cwd: ROOT_DIR,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: runnerEnv,
      });
      activeChildren.add(child);
      let output = '';
      let settled = false;
      const finish = (code, extraError) => {
        if (settled) return;
        settled = true;
        activeChildren.delete(child);
        const counts = parseSummaryCounts(output);
        for (const key of Object.keys(totals)) totals[key] += counts[key];
        if (extraError || code !== 0) {
          failures.push({
            label: job.label,
            code: code ?? 1,
            output: extraError ? `${output}\n${extraError.stack || extraError.message}` : output,
          });
        }
        resolveJob();
      };
      child.stdout.on('data', (chunk) => { output += chunk; });
      child.stderr.on('data', (chunk) => { output += chunk; });
      child.on('error', (err) => finish(1, err));
      child.on('close', (code, signal) => finish(signal ? 1 : (code ?? 1), null));
    });

    await Promise.all(Array.from({ length: Math.min(workers, jobs.length) }, async () => {
      while (!aborted && cursor < jobs.length) {
        const job = jobs[cursor++];
        await runJob(job);
      }
    }));

    for (const failure of failures) {
      process.stderr.write(`\n--- FAILED: ${failure.label} (exit ${failure.code}) ---\n`);
      process.stderr.write(failure.output);
      if (!failure.output.endsWith('\n')) process.stderr.write('\n');
    }

    const durationMs = Date.now() - startedAt;
    console.log(`ℹ runner sharded (${shared.length} shared in ${shardCount} shards, ${isolated.length} isolated, ${workers} workers)`);
    console.log(`ℹ tests ${totals.tests}`);
    console.log(`ℹ pass ${totals.pass}`);
    console.log(`ℹ fail ${totals.fail}`);
    console.log(`ℹ cancelled ${totals.cancelled}`);
    console.log(`ℹ skipped ${totals.skipped}`);
    console.log(`ℹ todo ${totals.todo}`);
    console.log(`ℹ duration_ms ${durationMs}`);

    exitCode = aborted || failures.length > 0 || totals.fail > 0 ? 1 : 0;
  }
} finally {
  process.off('SIGINT', forwardSignal);
  process.off('SIGTERM', forwardSignal);
  await mongo.stop();
}

process.exit(exitCode);

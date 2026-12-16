#!/usr/bin/env node
/**
 * loa-worker.js
 *
 * Residential-IP sidecar for LoaLogs. The bot on Railway hits Cloudflare
 * 403 when calling lostark.bible from a datacenter IP, while the same
 * requests and headers pass from a home IP.
 * This worker runs on Traine's PC, polls scrape_jobs in Mongo, fetches
 * bible from the residential IP, and writes the result back. The bot's
 * workerBibleClient picks up the result by jobId.
 *
 * Run:   node loa-worker.js
 * Stop:  Ctrl+C (graceful shutdown)
 *
 * Env: MONGODB_URI in LostArk_LoaLogs/.env (same file the bot uses).
 *
 * This file deliberately avoids importing bot/config.js, which would
 * fail validation on missing DISCORD_TOKEN / CHANNEL_ID. The worker
 * only needs MONGODB_URI.
 */

import 'dotenv/config';
import mongoose from 'mongoose';

import { claimAndProcessOne } from './bot/services/worker/scrape-worker.js';
import { startHeartbeat, stopHeartbeat } from './bot/services/worker/heartbeat.js';

const POLL_IDLE_MS = 1000;
const SHUTDOWN_TIMEOUT_MS = 15_000;

let stopping = false;
let heartbeatHandle = null;
let idleSleepTimer = null;
let wakeIdleSleep = null;

function sleepInterruptible(ms) {
  return new Promise((resolve) => {
    wakeIdleSleep = () => {
      if (idleSleepTimer) {
        clearTimeout(idleSleepTimer);
        idleSleepTimer = null;
      }
      wakeIdleSleep = null;
      resolve();
    };
    idleSleepTimer = setTimeout(() => {
      idleSleepTimer = null;
      wakeIdleSleep = null;
      resolve();
    }, ms);
  });
}

async function pollLoop() {
  while (!stopping) {
    let result;
    try {
      result = await claimAndProcessOne();
    } catch (err) {
      console.error(`[worker] iteration error: ${err.message}`);
      if (!stopping) await sleepInterruptible(POLL_IDLE_MS);
      continue;
    }

    if (result.state === 'idle' && !stopping) {
      await sleepInterruptible(POLL_IDLE_MS);
    }
  }
}

async function main() {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error('[worker] MONGODB_URI not set. Add it to LostArk_LoaLogs/.env.');
    process.exit(1);
  }

  // Explicitly join the bot's database. The bot on Railway connects to
  // `la_blacklist` (visible in Railway deploy logs); Atlas connection
  // strings copied without an explicit `/<dbName>` segment default to
  // `test`, which left the worker writing heartbeats into a different
  // database than the bot was reading from. dbName option here wins
  // over whatever the URI carries, so a local .env without the db
  // segment still routes to the right place. Override via env if the
  // bot's database name ever changes.
  const dbName = process.env.MONGODB_DB_NAME || 'la_blacklist';
  await mongoose.connect(uri, { dbName });
  const { host, name } = mongoose.connection;
  console.log(`[worker] connected to MongoDB host=${host} db=${name}`);
  console.log('[worker] polling scrape_jobs every', POLL_IDLE_MS, 'ms');

  heartbeatHandle = startHeartbeat();
  console.log('[worker] heartbeat started');

  let forceExitTimer = null;
  const requestShutdown = (signal) => {
    if (stopping) return;
    stopping = true;
    console.log(`\n[worker] ${signal} received, draining current job before exit...`);
    stopHeartbeat(heartbeatHandle);
    heartbeatHandle = null;
    wakeIdleSleep?.();
    forceExitTimer = setTimeout(() => {
      console.error(`[worker] ${signal} drain timed out after ${SHUTDOWN_TIMEOUT_MS}ms; forcing exit`);
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    forceExitTimer.unref?.();
  };
  process.once('SIGINT', () => requestShutdown('SIGINT'));
  process.once('SIGTERM', () => requestShutdown('SIGTERM'));

  try {
    await pollLoop();
  } finally {
    if (forceExitTimer) clearTimeout(forceExitTimer);
    stopHeartbeat(heartbeatHandle);
    await mongoose.disconnect().catch(() => {});
  }
}

main().catch(async (err) => {
  console.error('[worker] fatal:', err);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});

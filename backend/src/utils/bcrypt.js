/*
 * Drop-in replacement for `bcryptjs` that runs compare/hash on worker threads.
 *
 * bcryptjs is pure JavaScript: at cost 12 one compare costs ~270 ms of CPU, and its async
 * API still burns that CPU on the main thread. A burst of logins therefore froze every
 * other request in the process (measured: 40 concurrent logins pushed a dashboard GET to
 * 10 s p50). Here the work goes to a small pool of long-lived workers and the event loop
 * stays free.
 *
 * Same surface as bcryptjs for what the app uses: compare(), hash(), hashSync().
 * If a worker cannot be started (or BCRYPT_WORKERS=0) it falls back to bcryptjs in-process,
 * so behaviour never changes - only where the CPU time is spent.
 */
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import bcryptjs from 'bcryptjs';

const WORKER_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'workers', 'bcryptWorker.js');
const SIZE = (() => {
  const env = process.env.BCRYPT_WORKERS;
  if (env !== undefined && env !== '') return Math.max(0, Number(env) || 0);
  // Leave a core for the HTTP thread; a handful of workers is plenty for login traffic.
  return Math.max(1, Math.min(4, (os.cpus()?.length || 2) - 1));
})();

const workers = [];   // { w, busy }
const pending = new Map(); // id -> { resolve, reject, slot }
const queue = [];     // jobs waiting for a free worker
let nextId = 1;
let disabled = SIZE === 0;

function spawn() {
  const slot = { w: new Worker(WORKER_PATH), busy: false };
  slot.w.unref(); // never keep the process alive on its own
  slot.w.on('message', ({ id, ok, value, error }) => {
    const job = pending.get(id);
    pending.delete(id);
    slot.busy = false;
    if (job) (ok ? job.resolve(value) : job.reject(new Error(error)));
    pump();
  });
  const fail = (err) => {
    // Fail whatever this worker was doing, drop it, and let a replacement take over.
    for (const [id, job] of pending) {
      if (job.slot === slot) { pending.delete(id); job.reject(err instanceof Error ? err : new Error(String(err))); }
    }
    const i = workers.indexOf(slot);
    if (i >= 0) workers.splice(i, 1);
    pump();
  };
  slot.w.on('error', fail);
  slot.w.on('exit', (code) => { if (code !== 0) fail(new Error(`bcrypt worker exited with code ${code}`)); else fail(new Error('bcrypt worker exited')); });
  workers.push(slot);
  return slot;
}

function pump() {
  while (queue.length) {
    let slot = workers.find((s) => !s.busy);
    if (!slot && workers.length < SIZE) {
      try { slot = spawn(); } catch { disabled = true; }
    }
    if (disabled) { while (queue.length) runInline(queue.shift()); return; }
    if (!slot) return; // all busy - the next reply pumps again
    const job = queue.shift();
    slot.busy = true;
    job.slot = slot;
    pending.set(job.id, job);
    slot.w.postMessage({ id: job.id, op: job.op, args: job.args });
  }
}

function runInline(job) {
  const p = job.op === 'compare' ? bcryptjs.compare(...job.args) : bcryptjs.hash(...job.args);
  p.then(job.resolve, job.reject);
}

function run(op, args) {
  return new Promise((resolve, reject) => {
    const job = { id: nextId++, op, args, resolve, reject };
    if (disabled) return runInline(job);
    queue.push(job);
    pump();
  });
}

export const compare = (data, hash) => run('compare', [String(data), String(hash)]);
export const hash = (data, rounds) => run('hash', [String(data), Number(rounds)]);
export const hashSync = (data, rounds) => bcryptjs.hashSync(data, rounds);

export default { compare, hash, hashSync };

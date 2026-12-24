/** Long-lived bcrypt worker: answers {id, op, args} with {id, ok, value|error}. */
import { parentPort } from 'node:worker_threads';
import bcrypt from 'bcryptjs';

parentPort.on('message', ({ id, op, args }) => {
  try {
    let value;
    if (op === 'compare') value = bcrypt.compareSync(args[0], args[1]);
    else if (op === 'hash') value = bcrypt.hashSync(args[0], args[1]);
    else throw new Error(`unknown op ${op}`);
    parentPort.postMessage({ id, ok: true, value });
  } catch (e) {
    parentPort.postMessage({ id, ok: false, error: e?.message || String(e) });
  }
});

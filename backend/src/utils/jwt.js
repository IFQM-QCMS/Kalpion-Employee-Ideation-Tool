/** JWT helpers - the stateless replacement for PHP `$_SESSION`. */
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import config from '../config/index.js';

/*
 * Handed a plain string, jsonwebtoken first tries to parse it as a PEM public key, which
 * throws, and only then wraps it as a secret - on every single request. That throw/catch
 * showed up at ~2% of API CPU under load. Build the key object once; HS256 behaves the same.
 */
let keyObj = null;
let keyFor = null;
function secretKey() {
  const secret = config.jwt.secret;
  if (keyFor !== secret) { keyObj = crypto.createSecretKey(Buffer.from(String(secret), 'utf8')); keyFor = secret; }
  return keyObj;
}


export function signToken(payload) {
  return jwt.sign(payload, secretKey(), {
    algorithm: 'HS256',
    expiresIn: config.jwt.expiresIn, // seconds; mirrors SESSION_LIFETIME
  });
}

export function verifyToken(token) {
  // Algorithm pinned on both sides.
  return jwt.verify(token, secretKey(), { algorithms: ['HS256'] });
}

export default { signToken, verifyToken };

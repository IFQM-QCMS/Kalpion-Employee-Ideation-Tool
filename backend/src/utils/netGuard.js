/*
 * Outbound-connection guard (GTM - SSRF).
 *
 * An organisation admin can type a host the SERVER will connect to: the SMTP host (and the
 * "send test email" button that dials it, echoing the error back), and the OctaQube base URL.
 * Pointed at 127.0.0.1, the database container, or the cloud metadata address, that turned the
 * server into a probe of its own private network. Admin-typed hosts must resolve to public
 * addresses only.
 *
 * Operator-configured values (.env) are not passed through here - they are trusted. A test or
 * on-premise install can allow private targets with ALLOW_PRIVATE_OUTBOUND=1.
 */
import dns from 'node:dns/promises';
import net from 'node:net';
import { badRequest } from './respond.js';

function privateV4(ip) {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n))) return true;
  const [a, b] = p;
  return a === 0 || a === 10 || a === 127
    || (a === 100 && b >= 64 && b <= 127)        // carrier-grade NAT
    || (a === 169 && b === 254)                  // link-local, incl. 169.254.169.254 metadata
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 192 && b === 0)
    || (a === 198 && (b === 18 || b === 19))
    || a >= 224;                                 // multicast / reserved
}

function privateV6(ip) {
  const v = ip.toLowerCase();
  if (v === '::' || v === '::1') return true;
  if (v.startsWith('::ffff:')) return privateV4(v.slice(7));
  return /^(fc|fd|fe8|fe9|fea|feb)/.test(v);
}

export function isPrivateAddress(ip) {
  const fam = net.isIP(ip);
  if (fam === 4) return privateV4(ip);
  if (fam === 6) return privateV6(ip);
  return true;
}

export function privateOutboundAllowed() {
  return process.env.ALLOW_PRIVATE_OUTBOUND === '1' || process.env.NODE_ENV === 'test';
}

/** Throw unless `host` is a public hostname/IP. `what` names the field in the message. */
export async function assertPublicHost(host, what = 'host') {
  const h = String(host || '').trim().replace(/^\[|\]$/g, '');
  if (!h) return;
  if (privateOutboundAllowed()) return;
  const refuse = () => badRequest(
    `The ${what} must be a public internet address. Internal, private and local addresses are not allowed.`);
  if (/^localhost$/i.test(h) || /\.(local|internal|localhost)$/i.test(h)) throw refuse();
  let addrs;
  if (net.isIP(h)) {
    addrs = [h];
  } else {
    try {
      addrs = (await dns.lookup(h, { all: true })).map((a) => a.address);
    } catch {
      throw badRequest(`The ${what} "${h}" could not be found. Check the spelling.`);
    }
  }
  if (!addrs.length || addrs.some(isPrivateAddress)) throw refuse();
}

export default { assertPublicHost, isPrivateAddress };

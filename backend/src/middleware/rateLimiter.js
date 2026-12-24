/** Rate limiters. */
import rateLimit from 'express-rate-limit';

/*
 * General API cap - per PERSON, with a per-IP backstop.
 *
 * This used to be one budget per IP. Kalpion's customers are plants and offices where
 * hundreds of employees share one NAT address, and one page view makes several API calls,
 * so a busy shift shared 600 calls a minute between everyone and the whole site started
 * answering 429 for all of them at once.
 *
 * Signed-in traffic is now counted per user (GLOBAL_RATE_LIMIT a minute each). The key is
 * read from the bearer token WITHOUT verifying it - that happens later, in requireAuth - so a
 * forged token could mint fresh buckets; the per-IP backstop (GLOBAL_RATE_LIMIT_PER_IP,
 * default 10x) is what still bounds that. Signed-out traffic is per IP, as before.
 */
function tokenSubject(req) {
  const h = req.headers?.authorization || '';
  if (!h.startsWith('Bearer ')) return null;
  const part = h.slice(7).split('.')[1];
  if (!part || part.length > 4096) return null;
  try {
    const p = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    const id = p?.user?.id;
    return id ? `u:${p.org_slug || ''}:${id}` : null;
  } catch { return null; }
}
const perUserLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: Number(process.env.GLOBAL_RATE_LIMIT) || 600,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => tokenSubject(req) || `ip:${req.ip}`,
  message: { success: false, error: 'Too many requests. Please slow down.' },
});
const perIpBackstop = rateLimit({
  windowMs: 60 * 1000,
  max: Number(process.env.GLOBAL_RATE_LIMIT_PER_IP) || (Number(process.env.GLOBAL_RATE_LIMIT) || 600) * 10,
  standardHeaders: false,
  legacyHeaders: false,
  message: { success: false, error: 'Too many requests from this network. Please slow down.' },
});
export const globalLimiter = [perIpBackstop, perUserLimiter];

/*
 * Login / forgot-password / reset - failures only.
 *
 * Was 30 failures per IP per 15 minutes: thirty mistyped passwords across a whole plant
 * locked EVERYONE on that network out of signing in. Now per (IP, account) at
 * AUTH_RATE_LIMIT, with a per-IP backstop (AUTH_RATE_LIMIT_PER_IP, default 300) against
 * spraying many accounts from one address. Per-account lockout in authService still applies.
 */
const authIdentity = (req) => String(req.body?.email || req.body?.identifier || req.body?.phone || '').trim().toLowerCase();
const authPerAccountLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.AUTH_RATE_LIMIT) || 20,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `${req.ip}:${authIdentity(req)}`,
  message: { success: false, error: 'Too many authentication attempts. Please try again later.' },
});
const authPerIpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.AUTH_RATE_LIMIT_PER_IP) || 300,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: { success: false, error: 'Too many authentication attempts. Please try again later.' },
});
export const authLimiter = [authPerIpLimiter, authPerAccountLimiter];

/*
 * Account-identify (the sign-in screen's "does this exist, and does it have a password"
 * check). Every attempt counts against the budget, successful or not - this endpoint answers
 * 200 for all three outcomes (see authService.identifyAccount), so "skip successful requests"
 * (status < 400) would skip nearly everything and remove the budget entirely. That still has
 * to coexist with many real employees sharing one office/plant IP, so this is two budgets
 * rather than one flat per-IP cap:
 *
 *  - identifyPerIdentifierLimiter: per (IP, identifier) - catches a script hammering ONE
 *    identifier from one address. Low ceiling, because a real person never submits the same
 *    identifier 20+ times in 15 minutes.
 *  - identifyPerIpLimiter: per IP only, much higher ceiling - the backstop against sweeping
 *    many different identifiers from one address (enumeration), sized so a few hundred
 *    distinct employees behind one NAT in one window never trip it.
 *
 * Both run on every request; either one tripping is enough to reject it.
 */
const identifyPerIdentifierLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.IDENTIFY_RATE_LIMIT) || 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `${req.ip}:${String(req.body?.identifier || '').trim().toLowerCase()}`,
  message: { success: false, error: 'Too many attempts. Please try again later.' },
});

const identifyPerIpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  // A plant's whole shift signs in through one address within minutes.
  max: Number(process.env.IDENTIFY_RATE_LIMIT_PER_IP) || 1500,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many attempts. Please try again later.' },
});

export const identifyLimiter = [identifyPerIpLimiter, identifyPerIdentifierLimiter];

/** Expensive endpoints (AI rescoring, exports) - cheap to ask for, costly to serve. */
export const heavyLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'This operation is rate limited. Please try again later.' },
});

/*
 * GTM: endpoints that SEND an SMS cost real money per message. authLimiter counts only
 * failures, and a send "succeeds" - so a script could pump codes to any number all day (and
 * premium-rate numbers make that profitable for the attacker). Every send counts here: per
 * IP, and per destination, whichever trips first.
 */
const isTest = process.env.NODE_ENV === 'test';
const smsPerIp = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: Number(process.env.SMS_RATE_LIMIT_PER_IP) || (isTest ? 100000 : 15),
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many verification codes requested. Please try again in an hour.' },
});
const smsPerTarget = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: Number(process.env.SMS_RATE_LIMIT_PER_TARGET) || (isTest ? 100000 : 5),
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const b = req.body || {};
    const target = String(b.phone || b.new_phone || b.identifier || b.email || '').replace(/\s+/g, '').toLowerCase();
    // With no target in the body (a signed-in user's own number), key on the account.
    return target ? `t:${target.replace(/\D/g, '').slice(-10) || target}` : `u:${req.user?.id || req.ip}`;
  },
  message: { success: false, error: 'Too many codes have been sent to this number. Please try again in an hour.' },
});
export const smsLimiter = [smsPerIp, smsPerTarget];

export default { globalLimiter, authLimiter, identifyLimiter, heavyLimiter, smsLimiter };

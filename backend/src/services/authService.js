/** Authentication service - Node equivalent of PHP api/auth.php. */
import bcrypt from '../utils/bcrypt.js';
import crypto from 'node:crypto';
import config from '../config/index.js';
import { signToken } from '../utils/jwt.js';
import { masterDb } from '../database/master.js';
import { recordLogin } from './activityService.js';
import { resolveTenant, getTenantPool, sanitizeSlug } from '../database/tenant.js';
import {
  resolveTenantByLogin, indexUser, isEmail, normalizePhone, normalizeUsername,
} from './directoryService.js';
import { getOrgSettings, sendSmtpEmail, maskEmail } from './mailerService.js';
import { maskPhone } from './smsService.js';
import { badRequest, notFound, unauthorized, tooMany, ApiError } from '../utils/respond.js';
import * as verification from './verificationService.js';
import { assertNotInMaintenance } from './maintenanceService.js';
import logger from '../utils/logger.js';

// Brute-force lockout Persisted in ifqm_master.login_attempts.
const MAX_ATTEMPTS = 5;
const LOCKOUT_SECONDS = 900; // 15 min

// If the master DB is unreachable we still must not let guessing run free, so fall back to
// an in-process counter for the life of the process.
const memoryAttempts = new Map();

async function getFailedAttempts(id) {
  try {
    const [rows] = await masterDb().execute(
      `SELECT attempts,
              GREATEST(0, TIMESTAMPDIFF(SECOND, NOW(), locked_until)) AS locked_for
         FROM login_attempts WHERE login_id = ? LIMIT 1`,
      [id]
    );
    const row = rows[0];
    if (!row) return { count: 0, locked_for: 0 };
    return { count: Number(row.attempts) || 0, locked_for: Number(row.locked_for) || 0 };
  } catch {
    const m = memoryAttempts.get(id) || { count: 0, locked_until: 0 };
    const left = m.locked_until - Math.floor(Date.now() / 1000);
    return { count: m.count, locked_for: Math.max(0, left) };
  }
}

async function recordFailedAttempt(id) {
  try {
    // NOTE: inside ON DUPLICATE KEY UPDATE, MySQL evaluates the assignments in order, so
    // `attempts` in the second expression is the value ALREADY incremented by the first.
    await masterDb().execute(
      `INSERT INTO login_attempts (login_id, attempts, locked_until)
            VALUES (?, 1, NULL)
       ON DUPLICATE KEY UPDATE
            attempts     = attempts + 1,
            locked_until = IF(attempts >= ?, DATE_ADD(NOW(), INTERVAL ? SECOND), locked_until)`,
      [id, MAX_ATTEMPTS, LOCKOUT_SECONDS]
    );
  } catch {
    const m = memoryAttempts.get(id) || { count: 0, locked_until: 0 };
    m.count += 1;
    if (m.count >= MAX_ATTEMPTS) m.locked_until = Math.floor(Date.now() / 1000) + LOCKOUT_SECONDS;
    memoryAttempts.set(id, m);
  }
}

async function clearFailedAttempts(id) {
  try {
    await masterDb().execute('DELETE FROM login_attempts WHERE login_id = ?', [id]);
  } catch { /* best effort */ }
  memoryAttempts.delete(id);
}

/** First-letters-of-first-two-words initials (PHP array_map over name words). */
function initialsFrom(name) {
  return (
    String(name || '')
      .split(' ')
      .slice(0, 2)
      .map((w) => (w ? w[0].toUpperCase() : ''))
      .join('') || ''
  );
}

/** Authenticate a user (platform admin or tenant user). */
export async function login({ email, password, orgSlug, host, meta = {} }) {
  email = String(email || '').trim();
  // Deliberately NOT trimmed: the password must be compared exactly as the user set it.
  password = String(password ?? '');
  const cleanSlug = sanitizeSlug(orgSlug);

  if (!email || !password) throw badRequest('Enter your username, email or mobile number, and your password.');

  /*
   * GTM-007. The counter used to be keyed on identifier + organisation code. The code is
   * optional (the directory finds the organisation without it), so after five wrong passwords
   * the same account could simply be tried again with its code typed in - a fresh counter
   * every time. The account is what is being guessed at, so the account is what is counted:
   * one key per person however they write their identifier.
   */
  const phoneDigits = normalizePhone(email);
  const loginId = `id:${isEmail(email) ? email.toLowerCase()
    : phoneDigits ? String(phoneDigits).slice(-10) : email.toLowerCase()}`;

  // Lockout check
  const attempts = await getFailedAttempts(loginId);
  if (attempts.locked_for > 0) {
    // A locked account being hammered is precisely what an operator wants to see in the
    // activity feed, so it is recorded rather than only thrown.
    recordLogin({
      actorType: 'tenant_user', actorEmail: email, tenantSlug: cleanSlug || null,
      outcome: 'lockout', ip: meta.ip, userAgent: meta.userAgent, timeZone: meta.timeZone,
    });
    throw tooMany(
      `Too many failed attempts. Please try again in ${Math.ceil(attempts.locked_for / 60)} minute(s).`,
      { retry_after: attempts.locked_for }
    );
  }

  // Try platform admin first (ifqm_master.platform_admins)
  try {
    const master = masterDb();
    const [rows] = await master.execute(
      'SELECT * FROM platform_admins WHERE email = ? LIMIT 1',
      [email]
    );
    const pa = rows[0];
    if (pa) {
      const passwordOk = await bcrypt.compare(password, pa.password_hash);
      if (passwordOk) {
        // A platform admin reaches every tenant on the platform.
        const pending = [];
        if (!pa.email_verified_at) pending.push('email');
        if (!pa.phone_verified_at) pending.push('phone');

        const session = {
          id: `pa_${pa.id}`,
          name: pa.name,
          email: pa.email,
          role: 'platform_admin',
          avatar_initials: initialsFrom(pa.name) || 'PA',
          points: 0,
          ...(pending.length ? {
            must_verify: true,
            pending_verification: pending,
            // Shown on the verification screen so somebody can tell at a glance that a code is going
            // to an address they can actually open.
            verify_email: maskEmail(pa.email),
            verify_phone: maskPhone(pa.phone),
          } : {}),
        };
        await clearFailedAttempts(loginId);
        // KAL-032: the token carries only an id, not email/phone/name/etc - the auth
        // middleware re-reads the live row on every request anyway (loadLivePlatformAdmin),
        // so nothing ever reads these fields back out of the token itself, and a token that
        // leaked used to be a copy of the account's personal data along with it.
        const token = signToken({ user: { id: session.id }, platform_admin: true });
        logger.info(pending.length
          ? `auth: platform admin login ok, awaiting ${pending.join(' and ')} verification (${email})`
          : `auth: platform admin login ok (${email})`);
        recordLogin({
          actorType: 'platform_admin', actorId: pa.id, actorName: pa.name,
          actorEmail: pa.email, outcome: 'success', ip: meta.ip, userAgent: meta.userAgent, timeZone: meta.timeZone,
        });
        return { user: session, token };
      } else {
        await recordFailedAttempt(loginId);
        const after = await getFailedAttempts(loginId);
        const remaining = Math.max(0, MAX_ATTEMPTS - after.count);
        logger.warn(`auth: failed platform admin login for ${email} (${after.count}/${MAX_ATTEMPTS})`);
        recordLogin({
          actorType: 'platform_admin', actorId: pa.id, actorName: pa.name,
          actorEmail: pa.email, outcome: remaining > 0 ? 'failure' : 'lockout',
          ip: meta.ip, userAgent: meta.userAgent, timeZone: meta.timeZone,
        });
        throw unauthorized(
          remaining > 0
            ? `Invalid email or password. ${remaining} attempt(s) remaining.`
            : 'Too many failed attempts. Please try again in 15 minutes.'
        );
      }
    }
  } catch (e) {
    if (e instanceof ApiError) throw e;
    logger.warn('platform_admins lookup skipped', e.message);
  }

  // Everything above this line is the platform-admin path, and it RETURNS on a successful
  // login.
  await assertNotInMaintenance();

  // Tenant user auth The organisation code is optional now.
  const tenant = cleanSlug
    ? await resolveTenant({ slug: cleanSlug, host })
    : await resolveTenantByLogin(email);

  // The identifier matched no organisation.
  if (!tenant) {
    await bcrypt.compare(password, DUMMY_HASH);
    await recordFailedAttempt(loginId);
    recordLogin({
      actorType: 'tenant_user', actorEmail: email, tenantSlug: cleanSlug || null,
      outcome: 'failure', ip: meta.ip, userAgent: meta.userAgent, timeZone: meta.timeZone,
    });
    const after = await getFailedAttempts(loginId);
    const remaining = Math.max(0, MAX_ATTEMPTS - after.count);
    throw unauthorized(
      remaining > 0
        ? `Invalid sign-in details or password. ${remaining} attempt(s) remaining.`
        : 'Too many failed attempts. Please try again in 15 minutes.'
    );
  }

  const db = getTenantPool(tenant);

  // Match on email OR phone, whichever the person typed. Phones are stored in assorted
  // formats, so compare on digits only (last-10 suffix).
  const base =
    `SELECT u.*, UNIX_TIMESTAMP(u.password_changed_at) AS password_changed_ts,
            m.name AS manager_name
       FROM users u
       LEFT JOIN users m ON m.id = u.manager_id
      WHERE `;
  // Three kinds of identifier, resolved in the order that makes each of them unambiguous: an
  // address has an '@', a number reduces to digits, and a username is what is left - letters
  // with no '@', which by construction can be neither of the other two (see
  // directoryService.isUsername).
  const phoneKey = normalizePhone(email);
  const usernameKey = normalizeUsername(email);
  let where; let params;
  if (isEmail(email)) {
    where = 'LOWER(u.email) = ?';
    params = [email.toLowerCase()];
  } else if (phoneKey) {
    where = "REPLACE(REPLACE(REPLACE(REPLACE(u.phone,' ',''),'-',''),'+',''),'(','') LIKE ?";
    params = [`%${phoneKey}`];
  } else if (usernameKey) {
    where = 'LOWER(u.username) = ?';
    params = [usernameKey];
  } else {
    where = 'LOWER(u.email) = ?';
    params = [email.toLowerCase()];
  }
  const [rows] = await db.execute(`${base}${where} AND u.status = 'active' LIMIT 1`, params);
  const user = rows[0];

  // Always run the compare, even when the email matched nothing - against a burned dummy
  // hash.
  const passwordOk = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);
  if (!user || !passwordOk) {
    await recordFailedAttempt(loginId);
    const after = await getFailedAttempts(loginId);
    const remaining = Math.max(0, MAX_ATTEMPTS - after.count);
    logger.warn(`auth: failed login for ${loginId} (${after.count}/${MAX_ATTEMPTS})`);
    recordLogin({
      actorType: 'tenant_user', actorId: user?.id ?? null,
      actorName: user?.name ?? (email ? email.split('@')[0] : 'User'),
      actorEmail: email, tenantId: tenant?.id || null, tenantSlug: tenant?.slug || cleanSlug || null,
      outcome: remaining > 0 ? 'failure' : 'lockout', ip: meta.ip, userAgent: meta.userAgent, timeZone: meta.timeZone,
    });
    const err =
      remaining > 0
        ? `Invalid sign-in details or password. ${remaining} attempt(s) remaining.`
        : 'Too many failed attempts. Please try again in 15 minutes.';
    throw unauthorized(err);
  }

  const session = {
    id: user.id,
    employee_id: user.employee_id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    department: user.department,
    business_unit: user.business_unit,
    location: user.location,
    role: user.role,
    manager_id: user.manager_id,
    manager_name: user.manager_name,
    points: user.points,
    avatar_initials: user.avatar_initials || (user.name || '').charAt(0).toUpperCase(),
    // Bulk-imported employees sign in with a derived temporary password and can do nothing
    // else until they replace it (enforced server-side in the auth middleware).
    must_change_password: !!user.must_change_password,
    org_name: tenant.name,
    org_slug: tenant.slug,
  };

  await clearFailedAttempts(loginId);
  // Keep the login directory current (and self-heal it for a pre-existing user who was
  // resolved by the tenant scan rather than a directory row).
  indexUser(tenant, user).catch(() => {});
  // Stamp the organisation's last sign-in so the platform console can report which orgs have
  // gone quiet.
  if (tenant.id) {
    masterDb()
      .execute('UPDATE tenants SET last_login_at = NOW() WHERE id = ?', [tenant.id])
      .catch((e) => logger.warn('tenant last_login_at update failed', e.message));
  }
  // KAL-032: id only, not the rest of `session` - see the matching comment on the platform
  // admin token above.
  const token = signToken({
    user: { id: session.id },
    org_slug: tenant.slug,
    pwd_ts: Number(user.password_changed_ts) || 0,
  });
  logger.info(`auth: login ok (${email} @ ${tenant.slug})`);
  recordLogin({
    actorType: 'tenant_user', actorId: user.id, actorName: user.name, actorEmail: user.email,
    tenantId: tenant.id || null, tenantSlug: tenant.slug, outcome: 'success',
    ip: meta.ip, userAgent: meta.userAgent, timeZone: meta.timeZone,
  });
  return { user: session, token };
}

/*
 * KAL-032: logout used to be stateless - the server never heard about it, and the token the
 * browser discarded kept working against the API for the rest of its 8-hour life. Stamping
 * session_invalidated_at means the auth middleware now rejects that same token on its very
 * next request (see loadLiveUser / loadLivePlatformAdmin), everywhere it might still be held -
 * a second tab, a copy-pasted Authorization header, anything.
 */
export async function logout(req) {
  if (req.isPlatformAdmin) {
    const id = Number(String(req.user?.id || '').replace(/^pa_/, ''));
    if (id) {
      await masterDb().execute(
        'UPDATE platform_admins SET session_invalidated_at = NOW() WHERE id = ?', [id]
      );
    }
    return { success: true };
  }
  if (req.db && req.user?.id) {
    await req.db.execute(
      'UPDATE users SET session_invalidated_at = NOW() WHERE id = ?', [req.user.id]
    );
  }
  return { success: true };
}

/** Forgot-password: always returns a generic success (anti-enumeration). */
export async function forgotPassword({ email, orgSlug, host }) {
  email = String(email || '').trim().toLowerCase();
  const cleanSlug = sanitizeSlug(orgSlug);
  if (!email) throw badRequest('Email is required.');

  const generic = {
    success: true,
    message: 'If an account with that email exists, a reset link has been sent.',
  };

  // Resolve the organisation from the email itself when no org code was given.
  const tenant = cleanSlug
    ? await resolveTenant({ slug: cleanSlug, host })
    : await resolveTenantByLogin(email);
  if (!tenant) return generic; // unknown email same generic answer (no enumeration)
  const db = getTenantPool(tenant);

  const [rows] = await db.execute(
    "SELECT id, name FROM users WHERE LOWER(email) = ? AND status = 'active' LIMIT 1",
    [email]
  );
  const user = rows[0];
  if (!user) return generic;

  // Invalidate existing tokens, then issue a new one (1h TTL).
  await db.execute('DELETE FROM password_reset_tokens WHERE user_id = ?', [user.id]);

  // Split token: <selector>.<verifier>.
  const { token, selector, verifierHash } = await makeResetToken();

  // The database computes the expiry, and that is not a style preference.
  await db.execute(
    `INSERT INTO password_reset_tokens (user_id, selector, token_hash, expires_at)
          VALUES (?, ?, ?, DATE_ADD(NOW(), INTERVAL 1 HOUR))`,
    [user.id, selector, verifierHash]
  );

  try {
    const base = config.frontendBaseUrl.replace(/\/+$/, '');
    const resetUrl = `${base}/reset-password?token=${encodeURIComponent(token)}&org=${encodeURIComponent(tenant.slug)}`;
    const subject = 'Reset Your IFQM Password';
    const htmlBody =
      '<!DOCTYPE html><html><head><meta charset="UTF-8"></head>' +
      '<body style="font-family:Segoe UI,Arial,sans-serif;padding:24px;color:#1e293b;line-height:1.6">' +
      '<h2 style="color:#4f46e5;margin-top:0">IFQM - Password Reset Request</h2>' +
      `<p>Hi ${escapeHtml(user.name)},</p>` +
      '<p>We received a request to reset your Kalpion account password. Click the button below to set a new password. This link expires in 1 hour.</p>' +
      `<p style="margin:24px 0"><a href="${escapeHtml(resetUrl)}" style="display:inline-block;background:#4f46e5;color:#fff;padding:12px 24px;text-decoration:none;border-radius:8px;font-weight:bold;font-size:14px">Reset Password</a></p>` +
      '<p style="color:#64748b;font-size:12px">If you did not request this, you can safely ignore this email. The link will expire automatically.</p>' +
      '</body></html>';

    const { sendViaPlatform } = await import('./mailerService.js');
    await sendViaPlatform(email, user.name, subject, htmlBody);
    logger.info(`auth: password reset email sent to ${email} @ ${tenant.slug}`);
  } catch (e) {
    logger.error('Password reset email error', e.message);
  }

  return generic;
}

/*
 * Manual escape hatch for a no-email employee whose SMS OTP cannot reach them (bad number,
 * carrier outage, tenant SMS not configured). Reuses the same reset-token mechanism as
 * forgotPassword(), but there is nowhere to email it to, so the URL is handed straight back to
 * the admin to deliver in person - the same "shown to you, because you pass it on yourself"
 * pattern the import already uses for other admin-visible secrets.
 */
export async function issueActivationLink({ db, tenant, actor, userId }) {
  const id = Number(userId) || 0;
  if (!id) throw badRequest('Missing user id.');

  const [[user] = []] = await db.execute(
    "SELECT id, name, email, activated_at FROM users WHERE id = ? AND status = 'active' LIMIT 1",
    [id]
  );
  if (!user) throw notFound('User not found.');
  if (user.email) {
    throw badRequest('This employee has an email address - they can use "Forgot password" themselves.');
  }
  if (user.activated_at) {
    throw badRequest('This employee has already signed in and set their own password.');
  }

  await db.execute('DELETE FROM password_reset_tokens WHERE user_id = ?', [user.id]);
  const { token, selector, verifierHash } = await makeResetToken();
  await db.execute(
    `INSERT INTO password_reset_tokens (user_id, selector, token_hash, expires_at)
          VALUES (?, ?, ?, DATE_ADD(NOW(), INTERVAL 1 HOUR))`,
    [user.id, selector, verifierHash]
  );

  const base = config.frontendBaseUrl.replace(/\/+$/, '');
  const url = `${base}/reset-password?token=${encodeURIComponent(token)}&org=${encodeURIComponent(tenant.slug)}`;

  logger.info(`auth: activation link issued for user ${user.id} @ ${tenant.slug} by ${actor?.name || actor?.id || 'unknown'}`);
  return { success: true, url, expires_in: 3600 };
}

/** Reset password given a valid, unexpired token. */
// The emailed link still works and is unchanged.
/** Enough of an address or number to recognise, not enough to learn. */
function maskDestination(value) {
  const v = String(value || '').trim();
  if (!v) return '';
  if (v.includes('@')) {
    const [local, domain] = v.split('@');
    const head = local.slice(0, 2);
    return `${head}${'*'.repeat(Math.max(1, local.length - 2))}@${domain}`;
  }
  const digits = v.replace(/\D/g, '');
  return digits.length > 4 ? `••••••${digits.slice(-4)}` : v;
}

// 'registration_phone' is the first-time sign-in for a no-email employee - better-fitting,
// already carrier-approved SMS wording than 'password_reset' for someone who never had a
// password to reset. Anything else is rejected rather than silently falling back, since the
// purpose picks which SMS template gets used and a DLT gateway drops unapproved wording
// silently.
const RESET_CODE_PURPOSES = new Set(['password_reset', 'registration_phone']);

/*
 * A username does not identify a channel a code can travel over, so a code requested by
 * username is filed under the account's own phone (or email) instead - see "Where the code
 * actually goes" below. Both requesting AND verifying a code resolve through this same
 * function, so whichever form somebody types at either step, both land on the identical
 * `login_otps` row. Getting this out of sync is exactly how a code sent by username used to
 * come back "No verification code found" for a person reading out the very code they were
 * just sent, the moment they verified with the same username rather than a phone number.
 */
async function resolveResetTarget(identifier) {
  const { key, idType } = verification.classify(identifier);
  if (!key) return null;

  const tenant = await resolveTenantByLogin(key);
  if (!tenant) return null;

  let user = null;
  try {
    const db = getTenantPool(tenant);
    let sql;
    if (idType === 'email') {
      sql = "SELECT id, name, email, phone, activated_at FROM users WHERE LOWER(email) = ? AND status = 'active' LIMIT 1";
    } else if (idType === 'username') {
      sql = "SELECT id, name, email, phone, activated_at FROM users WHERE LOWER(username) = ? AND status = 'active' LIMIT 1";
    } else {
      sql = "SELECT id, name, email, phone, activated_at FROM users WHERE status = 'active' "
        + "AND REPLACE(REPLACE(REPLACE(phone,' ',''),'-',''),'+','') LIKE ?";
    }
    const [[u] = []] = await db.execute(sql, [idType === 'phone' ? `%${key}` : key]);
    user = u || null;
  } catch (e) {
    logger.warn('auth: reset-code lookup failed', e.message);
  }
  if (!user) return null;

  // Where the code actually goes / was filed under, regardless of what was typed to get here.
  let destination = key;
  if (idType === 'username') {
    const phone = String(user.phone || '').trim();
    const email = String(user.email || '').trim().toLowerCase();
    destination = phone || email;
    if (!destination) {
      logger.warn(`auth: reset by username "${key}" has no email or phone on the account`);
      return null;
    }
  }

  return { tenant, user, destination };
}

/*
 * The sign-in screen's first question: given whatever the person typed, where should they
 * land next? Unlike every other lookup in this file, the answer necessarily says whether the
 * identifier belongs to an account at all - that is the one thing a "just tell me what to do"
 * entry screen cannot work without. Kept as narrow as the rest of this file lets it be: three
 * named states and, for the one that needs it, a masked phone number - never a role, an
 * organisation name, or anything else about the account. Rate-limited on every attempt (see
 * identifyLimiter), not only failures, because unlike a login attempt a lookup that resolves
 * to a real account is not a "failure" to exempt from the budget.
 */
export async function identifyAccount({ identifier } = {}) {
  const raw = String(identifier || '').trim();
  if (!raw) throw badRequest('Enter your username, email address or mobile number.');

  // Platform-admin staff accounts are email + password from the day they are created - there
  // is no phone-only onboarding path for them, so there is nothing to detect here beyond
  // "yes, sign in with a password".
  if (isEmail(raw)) {
    try {
      const [rows] = await masterDb().execute(
        'SELECT id FROM platform_admins WHERE email = ? LIMIT 1', [raw.toLowerCase()]
      );
      if (rows[0]) return { next_step: 'PASSWORD_REQUIRED' };
    } catch (e) {
      logger.warn('identify: platform_admins lookup failed', e.message);
    }
  }

  const target = await resolveResetTarget(raw);
  if (!target) return { next_step: 'ACCESS_REQUEST_REQUIRED' };

  const { user } = target;
  // The one signal that actually distinguishes a phone-only, never-activated account: no
  // email to have received a temporary password by, and never having set one of its own.
  // (Mirrors the same check otpService.verifyOtp uses to refuse passwordless login to these
  // same accounts.)
  if (!user.email && !user.activated_at) {
    return { next_step: 'PHONE_VERIFICATION_REQUIRED', masked_phone: maskPhone(user.phone) };
  }
  return { next_step: 'PASSWORD_REQUIRED' };
}

/** The real password rule this deployment enforces, for the sign-in screen to display. */
export function passwordPolicy() {
  return { min_length: config.minPasswordLength };
}

export async function requestPasswordResetCode({ identifier, meta = {}, purpose = 'password_reset' } = {}) {
  if (!RESET_CODE_PURPOSES.has(purpose)) throw badRequest(`Unknown purpose "${purpose}".`);
  const generic = {
    success: true,
    message: 'If that is registered with us, a code has been sent to it.',
  };
  if (!verification.classify(identifier).key) {
    throw badRequest('Enter your username, registered email address or mobile number.');
  }

  // Same anti-enumeration rule as forgotPassword: an unknown identifier gets the identical
  // answer, so this cannot be used to test who has an account.
  const target = await resolveResetTarget(identifier);
  if (!target) return generic;
  const { tenant, user, destination } = target;

  await verification.sendCode({
    identifier: destination,
    purpose,
    name: user.name,
    tenantSlug: tenant.slug,
    userId: user.id,
    ip: meta.ip,
  });
  // The destination is echoed back - masked - because the caller typed a username and has no
  // way of knowing where the code went.
  return { ...generic, sent_to: maskDestination(destination) };
}

/** Exchange a correct code for a reset token. */
export async function verifyPasswordResetCode({ identifier, code, purpose = 'password_reset' } = {}) {
  if (!RESET_CODE_PURPOSES.has(purpose)) throw badRequest(`Unknown purpose "${purpose}".`);
  // Resolve the same way the code was requested, so a username lands on the phone/email it
  // was actually filed under rather than being looked up under the username itself. Falls
  // back to the raw identifier when resolution fails - that still answers "no code found"
  // rather than leaking whether the identifier is known.
  const target = await resolveResetTarget(identifier);
  const { row } = await verification.verifyCode({
    identifier: target ? target.destination : identifier, code, purpose,
  });
  if (!row?.tenant_slug || !row?.user_id) {
    throw badRequest('That code cannot be used to reset a password. Ask for a new one.');
  }

  const tenant = await resolveTenant({ slug: row.tenant_slug });
  const db = getTenantPool(tenant);
  const [[user] = []] = await db.execute(
    "SELECT id, name FROM users WHERE id = ? AND status = 'active' LIMIT 1", [row.user_id]
  );
  if (!user) throw unauthorized('That account is no longer active.');

  await db.execute('DELETE FROM password_reset_tokens WHERE user_id = ?', [user.id]);
  const { token, selector, verifierHash } = await makeResetToken();
  // Same clock as the row it is compared against - see the note in forgotPassword. Fifteen
  // minutes, not the hour a link gets.
  await db.execute(
    `INSERT INTO password_reset_tokens (user_id, selector, token_hash, expires_at)
          VALUES (?, ?, ?, DATE_ADD(NOW(), INTERVAL 15 MINUTE))`,
    [user.id, selector, verifierHash]
  );

  logger.info(`auth: reset code accepted for user ${user.id} @ ${tenant.slug}`);
  return {
    success: true,
    verified: true,
    // Fifteen minutes, not the hour an emailed link gets: the person is holding the code and
    // finishing now, so there is no reason to leave it lying open.
    token,
    org_slug: tenant.slug,
    expires_in: 900,
    message: 'Code accepted. Choose a new password.',
  };
}

export async function resetPassword({ token, password, orgSlug, host }) {
  token = String(token || '');
  password = String(password || '');
  const cleanSlug = sanitizeSlug(orgSlug);

  if (!token || !password) throw badRequest('Token and new password are required.');
  assertPasswordStrength(password);

  const tenant = await resolveTenant({ slug: cleanSlug, host });
  const db = getTenantPool(tenant);

  const matched = await findResetToken(db, token);
  if (!matched) throw badRequest('Invalid or expired reset link. Please request a new one.');

  const hash = await bcrypt.hash(password, BCRYPT_ROUNDS);

  // Stamping password_changed_at is what actually kills the old sessions: the auth
  // middleware rejects any JWT issued before this moment. must_change_password and
  // activated_at are cleared/stamped the same way changePassword() does, so a reset is a
  // complete activation for somebody who had never signed in before - not just a password
  // swap that leaves them still flagged as never-onboarded.
  await db.execute(
    `UPDATE users
        SET password_hash = ?, password_changed_at = NOW(), must_change_password = 0,
            activated_at = COALESCE(activated_at, NOW())
      WHERE id = ?`,
    [hash, matched.user_id]
  );
  // Burn every outstanding reset token for this user, not just the one used.
  await db.execute('DELETE FROM password_reset_tokens WHERE user_id = ?', [matched.user_id]);

  logger.info(`auth: password reset completed for user ${matched.user_id} @ ${tenant.slug}`);
  return { success: true, message: 'Password updated successfully. Please log in with your new password.' };
}

/** Check whether a reset token is still valid. */
export async function checkResetToken({ token, orgSlug, host }) {
  token = String(token || '');
  if (!token) throw badRequest('Token required.');
  const cleanSlug = sanitizeSlug(orgSlug);

  const tenant = await resolveTenant({ slug: cleanSlug, host });
  const db = getTenantPool(tenant);

  const matched = await findResetToken(db, token);
  return { success: true, valid: !!matched };
}

/** Change the password of the signed-in user. */
export async function changePassword(db, user, { currentPassword, newPassword, orgSlug }) {
  currentPassword = String(currentPassword ?? '');
  newPassword = String(newPassword ?? '');

  if (!currentPassword || !newPassword) {
    throw badRequest('Current and new password are required.');
  }

  const [rows] = await db.execute(
    'SELECT id, password_hash, must_change_password FROM users WHERE id = ? AND status = \'active\' LIMIT 1',
    [user.id]
  );
  const row = rows[0];
  if (!row) throw unauthorized('Your account is no longer active.');

  // Verify the current password even during a forced change: possession of a token alone
  // must not be enough to overwrite the credential.
  if (!(await bcrypt.compare(currentPassword, row.password_hash))) {
    throw badRequest('Your current password is incorrect.');
  }

  // The new password gets the full policy - the temporary one was exempt precisely because
  // it was temporary.
  assertPasswordStrength(newPassword, { label: 'New password' });

  if (await bcrypt.compare(newPassword, row.password_hash)) {
    throw badRequest('The new password must be different from your current one.');
  }

  const hash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
  await db.execute(
    `UPDATE users
        SET password_hash = ?, password_changed_at = NOW(), must_change_password = 0,
            activated_at = COALESCE(activated_at, NOW())
      WHERE id = ?`,
    [hash, user.id]
  );

  // Read the stamp back rather than assuming what NOW() produced - this value must match the
  // row exactly or the fresh token below would be rejected by the middleware as stale.
  const [after] = await db.execute(
    'SELECT UNIX_TIMESTAMP(password_changed_at) AS pwd_ts FROM users WHERE id = ?',
    [user.id]
  );
  const pwdTs = Number(after[0]?.pwd_ts) || 0;

  logger.info(`auth: password changed for user ${user.id}`);

  // Reissue. The stamp above invalidated every token issued earlier - including the one the
  // caller used to make this request - so without a fresh token the user would be logged out
  // by the very act of securing their account.
  const session = { ...user, must_change_password: false };
  // KAL-032: id only - see the comment on the login token above.
  const token = signToken({ user: { id: session.id }, org_slug: orgSlug || user.org_slug, pwd_ts: pwdTs });

  return { success: true, message: 'Password updated.', token, user: session };
}

/*
 * The self-service alternative to changePassword(): any signed-in user, any role, any
 * organisation, may change their own password by proving they hold their own registered
 * phone (or, lacking one, their own registered email - KAL-034) instead of already knowing
 * their current password. The identifier is always the one on the account's own row - never
 * one the caller supplies - so this can never be used to send a code to somebody else's
 * address or number. Phone is preferred whenever the account has one; email is only ever the
 * fallback for an account that does not, never an alternative offered to one that does.
 */
export async function requestPasswordChangeOtp(db, user) {
  const [[row] = []] = await db.execute(
    "SELECT phone, email FROM users WHERE id = ? AND status = 'active' LIMIT 1", [user.id]
  );
  const phone = String(row?.phone || '').trim();
  const email = String(row?.email || '').trim();
  if (!phone && !email) {
    throw badRequest('Your account has no mobile number or email on file. Ask your organisation admin to add one.');
  }

  if (phone) {
    const sent = await verification.sendCode({
      identifier: phone, purpose: 'change_password', name: user.name,
      tenantSlug: user.org_slug, userId: user.id,
    });
    return { ...sent, channel: 'sms', masked_phone: maskPhone(phone) };
  }
  const sent = await verification.sendCode({
    identifier: email, purpose: 'change_password_email', name: user.name,
    tenantSlug: user.org_slug, userId: user.id,
  });
  return { ...sent, channel: 'email', masked_email: maskEmail(email) };
}

/** Accept the code from requestPasswordChangeOtp and set the new password in one step. */
export async function confirmPasswordChangeOtp(db, user, { code, newPassword, orgSlug } = {}) {
  code = String(code || '').trim();
  newPassword = String(newPassword ?? '');
  if (!code) throw badRequest('Enter the verification code that was sent to you.');
  assertPasswordStrength(newPassword, { label: 'New password' });

  const [[row] = []] = await db.execute(
    "SELECT id, phone, email, password_hash FROM users WHERE id = ? AND status = 'active' LIMIT 1", [user.id]
  );
  if (!row) throw unauthorized('Your account is no longer active.');
  const phone = String(row.phone || '').trim();
  const email = String(row.email || '').trim();
  if (!phone && !email) throw badRequest('Your account has no mobile number or email on file.');

  // The code itself is the proof of identity here - there is no current password to check
  // first, which is the entire point of this path. Same phone-first priority as the request
  // side, so this checks the code against whichever channel actually sent it.
  await verification.verifyCode({
    identifier: phone || email, code, purpose: phone ? 'change_password' : 'change_password_email',
  });

  if (await bcrypt.compare(newPassword, row.password_hash)) {
    throw badRequest('The new password must be different from your current one.');
  }

  const hash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
  await db.execute(
    `UPDATE users
        SET password_hash = ?, password_changed_at = NOW(), must_change_password = 0,
            activated_at = COALESCE(activated_at, NOW())
      WHERE id = ?`,
    [hash, row.id]
  );

  const [after] = await db.execute(
    'SELECT UNIX_TIMESTAMP(password_changed_at) AS pwd_ts FROM users WHERE id = ?', [row.id]
  );
  const pwdTs = Number(after[0]?.pwd_ts) || 0;

  logger.info(`auth: password changed via ${phone ? 'phone' : 'email'} verification for user ${row.id}`);

  const session = { ...user, must_change_password: false };
  // KAL-032: id only - see the comment on the login token above.
  const token = signToken({ user: { id: session.id }, org_slug: orgSlug || user.org_slug, pwd_ts: pwdTs });

  return { success: true, message: 'Password updated.', token, user: session };
}

// Reset-token helpers
const BCRYPT_ROUNDS = 12; // ~250ms; was 10

// A real hash of nothing anyone knows, used to keep the compare running when the email
// matched no account (see login). Module-load cost, paid once.
const DUMMY_HASH = bcrypt.hashSync(crypto.randomBytes(32).toString('hex'), BCRYPT_ROUNDS);

/** Mint a `<selector>.<verifier>` reset token. Only the verifier is hashed. */
async function makeResetToken() {
  const selector = crypto.randomBytes(16).toString('hex'); // 32 chars, indexed
  const verifier = crypto.randomBytes(32).toString('hex'); // the actual secret
  return {
    token: `${selector}.${verifier}`,
    selector,
    verifierHash: await bcrypt.hash(verifier, BCRYPT_ROUNDS),
  };
}

/** Look a token up by selector (one indexed row one bcrypt compare). */
async function findResetToken(db, token) {
  const dot = token.indexOf('.');
  if (dot < 1) return null;
  const selector = token.slice(0, dot);
  const verifier = token.slice(dot + 1);
  if (!/^[a-f0-9]{32}$/.test(selector) || !verifier) return null;

  const [rows] = await db.execute(
    'SELECT id, user_id, token_hash FROM password_reset_tokens WHERE selector = ? AND expires_at > NOW() LIMIT 1',
    [selector]
  );
  const row = rows[0];
  if (!row) return null;
  return (await bcrypt.compare(verifier, row.token_hash)) ? row : null;
}

/*
 * One password policy for every path that sets a password (self-service reset,
 * admin-created accounts, new tenant admins).
 */
const WORST_PASSWORDS = new Set([
  'password', 'password1', 'password123', '12345678', '123456789', '1234567890',
  'qwertyuiop', 'letmein123', 'welcome123', 'admin123', 'iloveyou', 'changeme',
  'ifqm1234', 'ifqm@1234', 'passw0rd', 'p@ssw0rd', 'administrator',
]);

export function assertPasswordStrength(password, { label = 'Password' } = {}) {
  const pw = String(password ?? '');
  const min = config.minPasswordLength;

  if (pw.length < min) throw badRequest(`${label} must be at least ${min} characters.`);
  if (pw.length > 200) throw badRequest(`${label} is too long (max 200 characters).`);
  if (WORST_PASSWORDS.has(pw.toLowerCase())) {
    throw badRequest(`${label} is one of the most commonly guessed passwords. Choose another.`);
  }
  if (/^(.)\1+$/.test(pw)) throw badRequest(`${label} cannot be a single repeated character.`);
  return pw;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[c])
  );
}

export default {
  login, logout, forgotPassword, resetPassword, checkResetToken, changePassword, assertPasswordStrength,
  requestPasswordResetCode, verifyPasswordResetCode, issueActivationLink,
  identifyAccount, passwordPolicy,
  requestPasswordChangeOtp, confirmPasswordChangeOtp,
};

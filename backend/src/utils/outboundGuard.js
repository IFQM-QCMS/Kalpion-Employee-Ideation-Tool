/*
 * Outbound guard for non-production deployments.
 *
 * Staging runs on a copy of the live data, and that data is full of real addresses and phone
 * numbers (customers' employees, admins at real companies). Without this, every escalation,
 * digest and reminder the background jobs produce on staging would reach those people for
 * real - and an organisation with its own SMTP settings would send it from the customer's own
 * domain.
 *
 * Both switches are off unless set, so production behaves exactly as before.
 *
 *   OUTBOUND_MAIL_ALLOW   comma-separated list of addresses that may receive mail. `*` is a
 *                         wildcard and an entry starting with `@` means the whole domain:
 *                           yashasr@ifqm.org.in,yashasr+*@ifqm.org.in,@example.test
 *                         Anything else is held: logged (masked) and reported as delivered so
 *                         queues do not retry it forever. Set to `none` to hold everything.
 *   OUTBOUND_SMS_SUPPRESS =1 writes every text message to the server log instead of sending it
 *                         (including one-time codes, so testers can still sign in).
 */

const escape = (s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');

let cachedRaw = null;
let cachedRules = null;
function rules() {
  const raw = (process.env.OUTBOUND_MAIL_ALLOW || '').trim();
  if (raw === cachedRaw) return cachedRules;
  cachedRaw = raw;
  if (!raw) cachedRules = null;
  else if (raw.toLowerCase() === 'none') cachedRules = [];
  else {
    cachedRules = raw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
      .map((p) => (p.startsWith('@') ? `*${p}` : p))
      .map((p) => new RegExp(`^${escape(p).replace(/\*/g, '.*')}$`));
  }
  return cachedRules;
}

/** True when this deployment restricts mail and the address is not on its allow-list. */
export function mailHeld(address) {
  const r = rules();
  if (!r) return false;
  const a = String(address || '').trim().toLowerCase();
  return !r.some((re) => re.test(a));
}

/** True when text messages must be logged rather than sent. */
export function smsSuppressed() {
  return /^(1|true|yes|log)$/i.test(String(process.env.OUTBOUND_SMS_SUPPRESS || '').trim());
}

export default { mailHeld, smsSuppressed };

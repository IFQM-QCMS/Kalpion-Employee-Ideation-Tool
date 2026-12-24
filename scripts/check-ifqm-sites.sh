#!/usr/bin/env bash
# Read-only check that every IFQM public domain is serving ITS OWN application.
#
# The four tools (Skills, DWM, Kalpion, OctaQube) share one VPS and one gateway,
# and a gateway regression shows up as one of three symptoms, all of which this
# catches per domain:
#   - TLS failure        another site's certificate is presented (curl verifies
#                        the hostname, so a mismatch gives HTTP 000)
#   - wrong application  HTTP 200, but the page is a different tool's (title check)
#   - certificate expiry a certificate close to its end date
#
# It only issues GET requests and a TLS handshake. It changes nothing anywhere.
#
# Usage:  bash scripts/check-ifqm-sites.sh            # all four domains
#         bash scripts/check-ifqm-sites.sh kalpion    # one, by key
# Exit status is non-zero if any checked domain fails.

set -u

# key|domain|text the page <title> must contain
SITES=(
  "skills|skills.ifqm.org.in|IFQM Skills"
  "dwm|dwm.ifqm.org.in|DWM"
  "kalpion|kalpion.ifqm.org.in|Kalpion"
  "kalpion-staging|kalpion-staging.ifqm.org.in|Kalpion"
  "octaqube|octaqube.ifqm.org.in|OctaQube"
)

CERT_WARN_DAYS="${CERT_WARN_DAYS:-14}"
RETRIES="${RETRIES:-3}"
want="${*:-}"
failed=0

fail() {
  echo "::error::$1"
  failed=1
}

for entry in "${SITES[@]}"; do
  IFS='|' read -r key domain expect <<<"$entry"
  if [ -n "$want" ] && [[ " $want " != *" $key "* ]]; then
    continue
  fi

  # A few attempts, so one dropped request is not reported as an outage.
  code=000
  title=""
  for ((i = 1; i <= RETRIES; i++)); do
    body=$(curl -s --max-time 15 -w $'\n%{http_code}' "https://$domain/" 2>/dev/null || echo $'\n000')
    code="${body##*$'\n'}"
    title=$(printf '%s' "$body" | tr '\n' ' ' | grep -oiE '<title>[^<]*</title>' | head -1 | sed -E 's/<\/?title>//Ig')
    if [ "$code" = "200" ] && [[ "$title" == *"$expect"* ]]; then
      break
    fi
    [ "$i" -lt "$RETRIES" ] && sleep 5
  done

  if [ "$code" = "000" ]; then
    fail "$domain: HTTPS failed (000) - TLS certificate does not match the domain, or the site is unreachable."
  elif [ "$code" != "200" ]; then
    fail "$domain: answered HTTP $code."
  elif [[ "$title" != *"$expect"* ]]; then
    fail "$domain: answered 200 but the page title is '$title', expected it to contain '$expect' - the domain is routed to the wrong application."
  else
    echo "$domain: OK (HTTP 200, title '$title')"
  fi

  # Certificate expiry. Skipped quietly if openssl is not available.
  if command -v openssl >/dev/null 2>&1; then
    end=$(echo | openssl s_client -servername "$domain" -connect "$domain:443" 2>/dev/null \
      | openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2)
    if [ -n "$end" ]; then
      days=$(( ( $(date -d "$end" +%s) - $(date +%s) ) / 86400 ))
      if [ "$days" -lt "$CERT_WARN_DAYS" ]; then
        fail "$domain: TLS certificate expires in $days days ($end)."
      fi
    fi
  fi
done

exit "$failed"

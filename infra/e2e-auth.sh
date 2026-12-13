#!/usr/bin/env bash
# End-to-end sign-in through the gateway: code, consent, refresh, logout, delete.
# For CI and local runs with MAIL_MODE=log, where the login code is read from the auth-service log
# (or from E2E_CODE_COMMAND, if set).
# Usage: infra/e2e-auth.sh [base-url]   (default http://localhost)
set -euo pipefail

BASE="${1:-http://localhost}"
JAR=$(mktemp)
trap 'rm -f "$JAR"' EXIT
EMAIL="e2e-$(date +%s)-$RANDOM@example.com"

echo "Sign-in test against $BASE as $EMAIL"
ok() { printf '  ok    %s\n' "$1"; }
fail() {
  printf '  FAIL  %s\n' "$1"
  exit 1
}

# call <method> <path> [json-body] -> prints "<status> <body>"
call() {
  local args=(-s -b "$JAR" -c "$JAR" -X "$1" -w '\n%{http_code}')
  [ $# -ge 3 ] && args+=(-H 'content-type: application/json' --data "$3")
  local out
  out=$(curl "${args[@]}" "$BASE$2")
  printf '%s %s' "$(tail -n1 <<<"$out")" "$(sed '$d' <<<"$out")"
}

expect() { # expect <description> <expected-status> <method> <path> [body] [grep-pattern]
  local result
  result=$(call "$3" "$4" ${5:+"$5"})
  [ "${result%% *}" = "$2" ] || fail "$1: expected $2, got $result"
  if [ -n "${6:-}" ] && ! grep -q -- "$6" <<<"$result"; then fail "$1: body missing $6: $result"; fi
  ok "$1"
}

latest_code() {
  for _ in $(seq 1 20); do
    local code
    if [ -n "${E2E_CODE_COMMAND:-}" ]; then
      code=$(eval "$E2E_CODE_COMMAND")
    else
      code=$(docker compose logs auth --no-color 2>/dev/null |
        grep -o "\"to\":\"$EMAIL\",\"code\":\"[0-9]\{6\}\"" | tail -n1 |
        sed -n 's/.*"code":"\([0-9]\{6\}\)"/\1/p' || true)
    fi
    if [ -n "$code" ] && [ "$code" != "${1:-}" ]; then
      echo "$code"
      return
    fi
    sleep 0.5
  done
  fail "no login code for $EMAIL in the auth-service log"
}

expect "no session: /me is 401" 401 GET /api/auth/me
expect "bad address is refused" 400 POST /api/auth/code '{"email":"nope"}' invalid_email
expect "code requested" 200 POST /api/auth/code "{\"email\":\"$EMAIL\"}" '"sent":true'
CODE=$(latest_code)
WRONG=$([ "$CODE" = "000000" ] && echo 111111 || echo 000000)
expect "wrong code is refused, attempts counted" 400 POST /api/auth/verify \
  "{\"email\":\"$EMAIL\",\"code\":\"$WRONG\"}" '"attemptsLeft":4'
expect "right code signs in, consent still needed" 200 POST /api/auth/verify \
  "{\"email\":\"$EMAIL\",\"code\":\"$CODE\"}" '"consentRequired":true'
expect "/me knows the user" 200 GET /api/auth/me "" "$EMAIL"
expect "consent needs both boxes" 400 POST /api/auth/consent '{"adult":true}'
expect "consent recorded" 200 POST /api/auth/consent '{"adult":true,"accept":true}' '"consentRequired":false'
expect "session refresh" 200 POST /api/auth/refresh '{}'
expect "logout everywhere" 200 POST /api/auth/logout-all '{}'
expect "after logout everywhere: /me is 401" 401 GET /api/auth/me

expect "second code requested" 200 POST /api/auth/code "{\"email\":\"$EMAIL\"}"
CODE2=$(latest_code "$CODE")
expect "signed in again, consent remembered" 200 POST /api/auth/verify \
  "{\"email\":\"$EMAIL\",\"code\":\"$CODE2\"}" '"consentRequired":false'
expect "delete needs confirmation" 400 DELETE /api/auth/account '{}'
expect "account deleted" 200 DELETE /api/auth/account '{"confirm":true}' '"deleted":true'
expect "after delete: /me is 401" 401 GET /api/auth/me

expect "demo login" 200 POST /api/auth/demo '{}' '"isDemo":true'
expect "demo account cannot be deleted" 403 DELETE /api/auth/account '{"confirm":true}' demo_account
expect "logout" 200 POST /api/auth/logout '{}'

echo "All sign-in checks passed"

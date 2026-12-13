#!/usr/bin/env bash
# Checks a running stack from the outside, through the gateway.
# Usage: infra/smoke-test.sh [base-url]   (default http://localhost)
# On the server, SMOKE_RESOLVE="<domain>:443:127.0.0.1" makes curl reach the local
# gateway directly while still checking the real domain and certificate.
set -uo pipefail

BASE="${1:-http://localhost}"
BASE="${BASE%/}"
failures=0
CURL=(curl -s --max-time 10)
if [ -n "${SMOKE_RESOLVE:-}" ]; then CURL+=(--resolve "$SMOKE_RESOLVE"); fi

# Right after a deploy the gateway may still be getting its HTTPS certificate,
# so wait for it to answer (up to SMOKE_WAIT seconds, default 120) before checking.
deadline=$((SECONDS + ${SMOKE_WAIT:-120}))
until "${CURL[@]}" -o /dev/null "$BASE/"; do
  if [ "$SECONDS" -ge "$deadline" ]; then echo "Gateway did not answer at $BASE"; break; fi
  sleep 3
done

pass() { printf '  ok    %s\n' "$1"; }
fail() { printf '  FAIL  %s\n' "$1"; failures=$((failures + 1)); }

# expect_status <path> <status>
expect_status() {
  local code
  code=$("${CURL[@]}" -o /dev/null -w '%{http_code}' "$BASE$1")
  if [ "$code" = "$2" ]; then pass "$1 -> $2"; else fail "$1 -> expected $2, got $code"; fi
}

# expect_health <path> <service-name>
expect_health() {
  local body
  body=$("${CURL[@]}" "$BASE$1")
  if printf '%s' "$body" | grep -q "\"status\":\"ok\"" &&
    printf '%s' "$body" | grep -q "\"service\":\"$2\""; then
    pass "$1 -> $2 ok"
  else
    fail "$1 -> expected $2 ok, got: $body"
  fi
}

# expect_header <path> <header-name>
expect_header() {
  if "${CURL[@]}" -D - -o /dev/null "$BASE$1" | grep -qi "^$2:"; then
    pass "$1 has $2"
  else
    fail "$1 is missing $2"
  fi
}

echo "Smoke test against $BASE"

expect_status / 200
if "${CURL[@]}" "$BASE/" | grep -q "LabTrack"; then pass "/ shows LabTrack"; else fail "/ does not show LabTrack"; fi
expect_status /some/client/route 200

expect_health /api/auth/health auth-service
expect_health /api/results/health results-service
expect_health /api/ai/health ai-service

# extraction-service must not be reachable from outside.
expect_status /api/auth/me 401
expect_status /api/auth/jwks 200
expect_status /api/extraction/health 404
expect_status /api/unknown 404

expect_header / x-content-type-options
expect_header / content-security-policy
expect_header /api/auth/health x-request-id

if [ "$failures" -gt 0 ]; then
  echo "$failures check(s) failed"
  exit 1
fi
echo "All checks passed"

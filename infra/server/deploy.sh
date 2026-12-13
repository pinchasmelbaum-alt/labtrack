#!/usr/bin/env bash
# Runs on the server (called by the Deploy workflow through SSM).
# Usage: infra/server/deploy.sh <image-tag> <image-prefix>
set -euo pipefail

TAG="${1:?image tag required}"
PREFIX="${2:?image prefix required}"
APP_DIR=/opt/labtrack

cd "$APP_DIR"
if [ ! -f .env ]; then
  echo ".env is missing in $APP_DIR (copy .env.example and fill it in)" >&2
  exit 1
fi

# Secrets generated once, here on the server; they never leave it.
ensure_secret() {
  if ! grep -qE "^$1=.+" .env; then
    sed -i "/^$1=/d" .env
    printf '%s=%s\n' "$1" "$2" >> .env
    echo "Generated $1"
  fi
}
grep -qE '^OTP_PEPPER=.+' .env || ensure_secret OTP_PEPPER "$(openssl rand -hex 32)"
grep -qE '^JWT_PRIVATE_KEY=.+' .env ||
  ensure_secret JWT_PRIVATE_KEY "$(openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 2>/dev/null | base64 -w0)"

# Shell variables override the values in .env.
export IMAGE_TAG="$TAG" IMAGE_PREFIX="$PREFIX"

docker compose pull gateway auth results ai extraction
docker compose up -d --no-build --remove-orphans --wait --wait-timeout 240

# SITE_ADDRESS may list several addresses ("a.example, http://origin.example"); the first is
# the public HTTPS one that the smoke test checks.
SITE_ADDRESS=$(grep -E '^SITE_ADDRESS=' .env | cut -d= -f2- | cut -d, -f1 | tr -d ' ')
case "$SITE_ADDRESS" in
  :*) BASE_URL="http://localhost" ;;
  *)
    BASE_URL="https://${SITE_ADDRESS}"
    export SMOKE_RESOLVE="${SITE_ADDRESS}:443:127.0.0.1"
    ;;
esac
bash infra/smoke-test.sh "$BASE_URL"

# Keep the disk from filling up with old images.
docker image prune -f >/dev/null
echo "Deployed ${TAG}"

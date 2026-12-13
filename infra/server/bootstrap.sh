#!/usr/bin/env bash
# One-time setup of a fresh Amazon Linux 2023 server. Run as root:
#   sudo bash bootstrap.sh <github-owner>/<repo>
set -euo pipefail

REPO="${1:?usage: bootstrap.sh <github-owner>/<repo>}"
APP_DIR=/opt/labtrack

echo "== Docker and git"
dnf install -y docker git
systemctl enable --now docker

echo "== Docker Compose plugin"
ARCH=$(uname -m) # aarch64 on t4g, x86_64 on t3
mkdir -p /usr/local/lib/docker/cli-plugins
curl -fsSL "https://github.com/docker/compose/releases/latest/download/docker-compose-linux-${ARCH}" \
  -o /usr/local/lib/docker/cli-plugins/docker-compose
chmod +x /usr/local/lib/docker/cli-plugins/docker-compose
docker compose version

echo "== 2GB swap (the server has 2GB of RAM)"
if ! swapon --show | grep -q /swapfile; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  echo '/swapfile none swap defaults 0 0' >> /etc/fstab
fi

echo "== Application folder"
if [ ! -d "$APP_DIR/.git" ]; then
  git clone "https://github.com/${REPO}.git" "$APP_DIR"
fi
if [ ! -f "$APP_DIR/.env" ]; then
  cp "$APP_DIR/.env.example" "$APP_DIR/.env"
  chmod 600 "$APP_DIR/.env"
fi

cat <<EOF

Done. Next:
  1. Edit $APP_DIR/.env: SITE_ADDRESS=<your domain> and long random passwords
     (letters and digits only, they go into database URLs).
  2. Point the domain's DNS A record at this server's Elastic IP.
  3. Push to main: the Deploy workflow rolls out the images.
EOF

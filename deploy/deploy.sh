#!/usr/bin/env bash
# Installed by hand as /opt/nyaya-v3/deploy.sh (owner root) and tied to GitHub's key in /home/deploy/.ssh/authorized_keys:
#   command="/opt/nyaya-v3/deploy.sh",restrict ssh-ed25519 AAAA... github-nyaya-v3
# so that key can run only this. GitHub sends the commit as the SSH command and a short-lived registry token on stdin.
# By hand, for a release that is still on the server: sudo -u deploy /opt/nyaya-v3/deploy.sh <full commit id>
#
# Checks for database changes that are not applied yet, starts the release, waits until both containers are healthy, and
# goes back to the previous release if they are not. It never changes the database.
# The pipeline's log is public, so nothing here prints container logs, addresses or settings.
set -euo pipefail

REPO=gowtham0210/nyaya_backend_and_cms
IMAGES=(ghcr.io/gowtham0210/nyaya-backend ghcr.io/gowtham0210/nyaya-cms)
cd /opt/nyaya-v3

new="${SSH_ORIGINAL_COMMAND:-${1:-}}"
[[ "$new" =~ ^[0-9a-f]{40}$ ]] || { echo "Expected a full commit id"; exit 2; }
token=""
if [[ -n "${SSH_ORIGINAL_COMMAND:-}" ]]; then IFS= read -r token || true; fi

# One deployment at a time.
exec 9>.deploy.lock
flock -w 600 9

# A separate registry sign-in, so the one other projects use on this server is not touched.
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
export DOCKER_CONFIG="$work/docker"

old="$(sed -n 's/^IMAGE_TAG=//p' .env 2>/dev/null | tail -1 || true)"
curl -fsSL --retry 3 "https://raw.githubusercontent.com/$REPO/$new/deploy/docker-compose.yml" -o "$work/docker-compose.yml"
next() { IMAGE_TAG="$new" docker compose -f "$work/docker-compose.yml" --project-directory /opt/nyaya-v3 "$@"; }
start() { docker compose up -d --wait --wait-timeout 120; }

echo "Downloading $new"
if [[ -n "$token" ]]; then
  docker login ghcr.io -u gowtham0210 --password-stdin <<<"$token" >/dev/null 2>&1 || { echo "Registry sign-in failed"; exit 1; }
fi
next pull --quiet --policy missing

echo "Checking the database (read only)"
if ! plan="$(next run --rm --no-deps -T nyaya-v3-api node scripts/migrate.js </dev/null 2>/dev/null)"; then
  echo "The database could not be read. The running release was not changed."
  exit 1
fi
if pending="$(grep '^pending:' <<<"$plan")"; then
  echo "These database changes must be applied by hand first (see deploy/README.md). The running release was not changed."
  echo "$pending"
  exit 1
fi

echo "Starting $new"
if [[ -f docker-compose.yml ]]; then cp docker-compose.yml "$work/previous.yml"; fi
cp "$work/docker-compose.yml" docker-compose.yml
echo "IMAGE_TAG=$new" > .env
if ! start >/dev/null 2>&1; then
  echo "Release $new did not become healthy. For the reason, run on the server: docker logs nyaya-v3-api"
  if [[ -n "$old" && "$old" != "$new" && -f "$work/previous.yml" ]]; then
    echo "Going back to $old"
    cp "$work/previous.yml" docker-compose.yml
    echo "IMAGE_TAG=$old" > .env
    if start >/dev/null 2>&1; then echo "Release $old is running again"; else echo "Release $old did not start either"; fi
  fi
  exit 1
fi
echo "Release $new is running"

# Keep only this release and the previous one. Other projects' images are not touched.
for image in "${IMAGES[@]}"; do
  docker image ls "$image" --format '{{.Repository}}:{{.Tag}}' | grep -vxF -e "$image:$new" -e "$image:${old:-$new}" | xargs -r docker image rm >/dev/null 2>&1 || true
done

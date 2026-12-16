#!/usr/bin/env bash
# Runs on the server: ./deploy.sh <image tag>
# Downloads the release, checks for database changes that are not applied yet, starts it, waits until both containers
# are healthy, and goes back to the previous release if they are not. It never changes the database.
# The pipeline's log is public, so nothing here prints container logs, addresses or settings.
set -euo pipefail
cd "$(dirname "$0")"

new="${1:?usage: ./deploy.sh <image tag>}"
[[ "$new" =~ ^[A-Za-z0-9._-]+$ ]] || { echo "Invalid image tag"; exit 1; }
[[ -f backend.env ]] || { echo "backend.env is missing. Create it from backend.env.example."; exit 1; }
touch .env
old="$(sed -n 's/^IMAGE_TAG=//p' .env | tail -1)"

save_tag() { { grep -v '^IMAGE_TAG=' .env || true; echo "IMAGE_TAG=$1"; } > .env.tmp && mv .env.tmp .env; }
start() { IMAGE_TAG="$1" docker compose up -d --wait --wait-timeout 120; }

# "missing": a release that is already here needs no sign-in to the registry, so going back by hand works.
echo "Downloading $new"
IMAGE_TAG="$new" docker compose pull --quiet --policy missing

echo "Checking the database (read only)"
if ! plan="$(IMAGE_TAG="$new" docker compose run --rm --no-deps -T backend node scripts/migrate.js 2>/dev/null)"; then
  echo "The database could not be read. The running release was not changed."
  exit 1
fi
if pending="$(grep '^pending:' <<<"$plan")"; then
  echo "These database changes must be applied by hand first (see deploy/README.md). The running release was not changed."
  echo "$pending"
  exit 1
fi

echo "Starting $new"
if start "$new" >/dev/null 2>&1; then
  save_tag "$new"
  echo "Release $new is running"
else
  echo "Release $new did not become healthy. For the reason, run on the server: docker compose logs backend cms"
  if [[ -n "$old" && "$old" != "$new" ]]; then
    echo "Going back to $old"
    start "$old" >/dev/null 2>&1 && echo "Release $old is running again" || echo "Release $old did not start either"
  fi
  exit 1
fi

# Keep only this release and the previous one. Other images on the server are not touched.
IMAGE_TAG="$new" docker compose config --images | sed 's/:[^:]*$//' | while read -r repo; do
  docker image ls "$repo" --format '{{.Repository}}:{{.Tag}}' | grep -vxF -e "$repo:$new" -e "$repo:${old:-$new}" | xargs -r docker image rm >/dev/null 2>&1 || true
done

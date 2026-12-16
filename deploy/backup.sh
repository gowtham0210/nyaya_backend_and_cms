#!/usr/bin/env bash
# Nightly copy of nyaya_v3, kept on the server for 14 days. Installed as /opt/nyaya-v3/backup.sh, run by
# /etc/cron.d/nyaya-v3-backup. The copies hold personal data and password hashes: readable by root only.
#
# Check a copy:    docker exec -i nyaya-v2-db-1 pg_restore --list < FILE
# Restore a copy into a NEW database first, never straight over the live one.
set -euo pipefail
umask 077
cd /opt/nyaya-v3/backups
out="nyaya_v3-$(date -u +%F-%H%M).dump"
trap 'rm -f "$out.tmp"' EXIT
docker exec nyaya-v2-db-1 pg_dump -U nyaya -d nyaya_v3 -Fc > "$out.tmp"
docker exec -i nyaya-v2-db-1 pg_restore --list < "$out.tmp" >/dev/null # refuse to keep a copy that cannot be read
mv "$out.tmp" "$out"
find . -name 'nyaya_v3-*.dump' -mtime +14 -delete
echo "$(date -u +%FT%TZ) saved $out ($(du -h "$out" | cut -f1))"

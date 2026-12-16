# Deploying Nyaya v3

| Container | What it is | Public address |
|---|---|---|
| `nyaya-v3-api` | Express API | https://nyayaapi.deepwebstudio.dev |
| `nyaya-v3-cms` | React CMS, static files | https://nyayacms.deepwebstudio.dev |

Both run on the shared server in `/opt/nyaya-v3`. The shared web server (`yercaud-nginx-1`) handles HTTPS. The database
is `nyaya_v3` in the container `nyaya-v2-db-1`, which belongs to the nyaya-v2 project: do not remove that project.

## What the pipeline does

File: `.github/workflows/ci-cd.yml`

1. **Every pull request:** runs the backend and CMS tests, and checks that both containers build.
2. **Every change on `main`:** does the same, stores both containers in the GitHub container registry and starts
   `deploy.sh` on the server.
3. **`deploy.sh`** starts the new release and waits until it is healthy. If it is not, it goes back to the previous one.

To stop automatic deployments, set the repository variable `DEPLOY_ENABLED` to anything but `true`. Flutter tests are not
part of this pipeline.

## Where the settings are

| Where | What |
|---|---|
| `/opt/nyaya-v3/backend.env` on the server | Database password, `JWT_SECRET`, mail settings. Never in GitHub. Example: `backend.env.example` |
| GitHub environment `production`, secrets | `SSH_HOST`, `SSH_USER`, `SSH_PRIVATE_KEY`, `SSH_KNOWN_HOSTS` |
| GitHub repository variables | `CMS_API_BASE_URL` (built into the CMS), `DEPLOY_ENABLED` |

GitHub's key belongs to the user `deploy` and can only run `/opt/nyaya-v3/deploy.sh`.

## Files installed by hand

The pipeline updates only `docker-compose.yml`. After changing one of these in the repository, copy it to the server as root:

| File | On the server |
|---|---|
| `deploy.sh` | `/opt/nyaya-v3/deploy.sh` |
| `backup.sh` | `/opt/nyaya-v3/backup.sh` |
| `backup.cron` | `/etc/cron.d/nyaya-v3-backup` |
| `nginx-api.conf`, `nginx-cms.conf` | `/opt/yercaud/nginx/user_conf.d/nyaya-v3-api.conf` and `nyaya-v3-cms.conf`, then `docker kill --signal=HUP yercaud-nginx-1` |

## Database changes

The pipeline never changes the database. If a release contains a change that is not applied yet, the deployment stops and
the running release stays. Then, as root in `/opt/nyaya-v3`, make a backup and apply the change:

```bash
./backup.sh
```

```bash
IMAGE_TAG=<commit> docker compose run --rm --no-deps -e MIGRATE_CONFIRM_HOST=nyaya-v2-db-1 -e MIGRATE_CONFIRM_DATABASE=nyaya_v3 nyaya-v3-api node scripts/migrate.js --apply
```

Then run the deployment again from the Actions page. Going back to an older release does not undo database changes.

## Daily use, on the server in `/opt/nyaya-v3`

| Task | Command |
|---|---|
| See the state | `docker compose ps` |
| Read the logs | `docker logs -f nyaya-v3-api` |
| Apply a change in `backend.env` | `docker compose up -d --wait` |
| Go back to the previous release | `sudo -u deploy ./deploy.sh <full commit id>` |

A copy of the database is made every night in `/opt/nyaya-v3/backups` and kept for 14 days. It is on the same server, so
it does not help if the whole server is lost.

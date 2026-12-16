# Deploying the backend and the CMS

Two containers run on the server:

| Container | What it is | Port on the server (local only) |
|---|---|---|
| `backend` | Express API | 5000 |
| `cms` | React CMS, static files | 8100 |

The database is not in a container here. The backend connects to the PostgreSQL you name in `backend.env`.

## What the pipeline does

File: `.github/workflows/ci-cd.yml`

1. **Every pull request:** runs the backend and CMS tests, and checks that both containers build.
2. **Every change on `main`:** does the same, stores both containers in the GitHub container registry, connects to the
   server over SSH and runs `deploy.sh`.
3. **`deploy.sh`** starts the new release and waits until it is healthy. If it is not, it goes back to the previous one.

Step 2 stays off until `DEPLOY_ENABLED` is `true`. Flutter tests are not part of this pipeline.

## Set up the server (once)

1. Install Docker Engine with Docker Compose 2.30 or newer. The server must be a normal Intel/AMD (x86-64) machine.
2. Create a user for deployments that may run Docker. This user is as powerful as root, so use it for nothing else:

   ```bash
   sudo useradd -m -s /bin/bash deploy && sudo usermod -aG docker deploy
   ```

3. On your own computer, create a key only for this, and add `nyaya_deploy.pub` to `/home/deploy/.ssh/authorized_keys`:

   ```bash
   ssh-keygen -t ed25519 -N "" -C nyaya-deploy -f nyaya_deploy
   ```

4. As `deploy`, create the folder `~/nyaya`, copy `backend.env.example` there as `backend.env`, fill it in, and run
   `chmod 600 backend.env`.
5. If port 5000 or 8100 is in use, put `BACKEND_PORT=...` or `CMS_PORT=...` in `~/nyaya/.env`.
6. Point two names at the server, for example `api.example.com` and `cms.example.com`, and put a web server with HTTPS in
   front. See `nginx.example.conf`.

## Set up GitHub (once)

Create an environment named `production` (Settings > Environments), limit it to the `main` branch, and add these secrets
to it. You can also require a person to approve each deployment there.

| Secret | Value |
|---|---|
| `SSH_HOST` | server address |
| `SSH_PORT` | only if it is not 22 |
| `SSH_USER` | `deploy` |
| `SSH_PRIVATE_KEY` | content of the file `nyaya_deploy` |
| `SSH_KNOWN_HOSTS` | output of `ssh-keyscan -t ed25519 <server address>` (add `-p <port>` if it is not 22). Compare it with the server's own key |

Add these repository variables (Settings > Secrets and variables > Actions > Variables):

| Variable | Value |
|---|---|
| `CMS_API_BASE_URL` | for example `https://api.example.com/api/v1` |
| `DEPLOY_ENABLED` | `true`, when everything above is ready |

Database passwords and `JWT_SECRET` stay in `backend.env` on the server. They are never in GitHub.

## Database changes

The pipeline never changes the database. If a release contains a change that is not applied yet, the deployment stops and
the running release stays. Then, on the server in `~/nyaya`, after a backup:

```bash
IMAGE_TAG=<commit> docker compose run --rm --no-deps -e MIGRATE_CONFIRM_HOST=<DB_HOST> -e MIGRATE_CONFIRM_DATABASE=<DB_NAME> backend node scripts/migrate.js --apply
```

Then run the deployment again from the Actions page. The script accepts only the database `nyaya_v3` and the user
`nyaya_v3_dev` (see `backend/scripts/migrate.js`).

Going back to an older release does not undo database changes.

## Daily use, on the server in `~/nyaya`

| Task | Command |
|---|---|
| See the state | `docker compose ps` |
| Read the logs | `docker compose logs -f backend` |
| Apply a change in `backend.env` | `docker compose up -d --wait` |
| Go back to the previous release | `./deploy.sh <older commit>` (the previous one is kept on the server) |

# Server Setup & First Deploy Runbook

Target: the production VM configured as `HOST_ADDRESS` in the repository variables, accessed as `HOST_USER`.

After the one-time setup below, **all subsequent deploys are fully automated** — pushing to `main` triggers the CI/CD pipeline, which writes the `.env`, copies the compose file, and restarts the container.

---

## 1. Configure GitHub for CD

See [CONTRIBUTING.md](../CONTRIBUTING.md#cicd-secrets-and-variables) for the full list. The minimum required before CD will work:

**Repo secret** (repo → Settings → Secrets and variables → Actions → **Secrets**):
- `HOST_DEPLOY_KEY` — ED25519 private key whose public half is in `~/.ssh/authorized_keys` on the server

**Repo variables** (repo → Settings → Secrets and variables → Actions → **Variables**):
- `HOST_ADDRESS` = the server's hostname or IP
- `HOST_USER` = the SSH user on the server
- All application variables (`DISCORD_CLIENT_ID`, `ROLE_MAP`, etc.)

**Repo secrets**:
- `DISCORD_TOKEN`, `WILDAPRICOT_API_KEY`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`

### Generating the deploy key

```bash
ssh-keygen -t ed25519 -C "github-actions-amsat-discord-bot" -f ~/.ssh/amsat_deploy_key -N ""
# Add the public key to the server:
ssh-copy-id -i ~/.ssh/amsat_deploy_key.pub <user>@<server>
# Add the private key to GitHub as the HOST_DEPLOY_KEY repo secret.
cat ~/.ssh/amsat_deploy_key
```

---

## 2. First Deploy

Trigger the first deploy by pushing to `main` (or re-running the last workflow run). The CD pipeline will:

1. Create `/opt/services/amsat-discord-bot/` on the server if it doesn't exist
2. Copy `deploy/docker-compose.yml` to the server
3. Generate `.env` from GitHub secrets/vars and copy it to the server
4. Log in to ACR using `AZURE_ACR_CLIENT_ID` / `AZURE_ACR_CLIENT_SECRET`
5. Run `docker compose pull && docker compose up -d --force-recreate`

To verify on the server:

```bash
cd /opt/services/amsat-discord-bot
docker compose logs -f
```

Watch for `Logged in as` and `Registered N commands` to confirm a clean start. Slash commands register automatically on startup.

The startup log also has a `Database opened` line with the path, whether the file is new, when it was created and the number of verified members. On a server that replaces another one, a `Started with a NEW, EMPTY database` warning means the old database wasn't copied: see below.

---

## Moving or restoring the database

All bot state (verified members, pending codes, usage stats) is one SQLite file: `/opt/services/amsat-discord-bot/data/bot.db` on the host, `/data/bot.db` in the container. **A new server, or a change to the volume in the compose file, starts with an empty database** unless you copy it. Members then show as 0 in `/admin version` and `/admin stats`, `/membership` says "Not Verified", and the nightly sync stops managing their roles (#42).

The database runs in WAL mode: until the bot shuts down cleanly, recent writes can be in `bot.db-wal` next to `bot.db`. Stop the bot first (it checkpoints the WAL into `bot.db` on shutdown), or copy all three files (`bot.db`, `bot.db-wal`, `bot.db-shm`) together.

**Count the members in a `bot.db`** (the image has no `sqlite3` CLI, so use its Node):

```bash
docker run --rm -v /path/to/dir:/d:ro --entrypoint node amsatorg.azurecr.io/amsat-discord-bot:latest \
  -e "const D=require('better-sqlite3'); const db=new D('/d/bot.db',{readonly:true}); console.log(db.prepare('SELECT COUNT(*) c, MAX(verified_at) last FROM verified_members').get())"
```

**Find old databases** on a host: `sudo find / -xdev -name 'bot.db*' 2>/dev/null`, `docker volume ls | grep -i bot` (before June 2026 the compose file used a named volume, `bot-data`), and `docker inspect amsat-discord-bot --format '{{json .Mounts}}'` for what the running container uses.

**Move it to this server:**

```bash
# On the old host: stop the bot so bot.db is complete, then copy it over
docker stop amsat-discord-bot
scp /opt/services/amsat-discord-bot/data/bot.db* <user>@<new-host>:/tmp/

# On the new host
cd /opt/services/amsat-discord-bot
docker compose stop
# Move the empty database aside, WAL files included: a stale bot.db-wal
# next to a different bot.db would be applied to it.
sudo mkdir -p data/replaced-$(date +%F) && sudo mv data/bot.db* data/replaced-$(date +%F)/ 2>/dev/null || true
sudo mv /tmp/bot.db* data/
docker compose up -d
docker compose logs bot | grep 'Database opened'   # newFile false, verifiedMembers as expected
```

Then check `/admin version` in Discord. Leave the old host's bot stopped: two bots with the same token fight over the same commands.

---

## 3. Uptime Kuma Monitoring

The bot has no public HTTP endpoint. Options:

- **Docker container monitor** — works if Uptime Kuma runs on the same host (`amsat-discord-bot` container name)
- **HTTP health endpoint** — add a lightweight `GET /health → 200` Express endpoint to the bot, expose it on a local port, and monitor that

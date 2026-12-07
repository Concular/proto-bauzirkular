# Deploying a prototype to a Linux server with SQLite + Litestream

The prototype keeps data Concore does not have in its own SQLite file (`src/server/db/`). On a
server, [Litestream](https://litestream.io) streams every change of that file to S3-compatible
storage, so a lost disk or a new server costs at most a few seconds of writes.

```
 ┌──────────────── Linux server (e.g. Hetzner CX22) ────────────────┐
 │  Caddy :443 ──► 127.0.0.1:3000  prototype container                │
 │                                  ├─ node server.js  ──► /data/app.db (volume)
 │                                  └─ litestream replicate ─┐        │
 └───────────────────────────────────────────────────────────┼───────┘
                                                             ▼
                        S3 bucket (Hetzner Object Storage or AWS S3)
                        s3://concular-prototypes/<prototype>/app.db
```

Two ways to run it. Both use the same backup:

- **A. Docker (recommended).** The image from the repo's `Dockerfile` contains the app *and*
  Litestream. Every prototype carries its own backup; the server only needs Docker.
- **B. Without Docker.** Node runs the app under systemd and **one** Litestream service backs
  up every prototype on the server.

Versions used here: Litestream **0.5.18** (config format 0.5: one `replica` per database),
Node 22, Debian 12 / Ubuntu 24.04.

---

## 1. Rules that keep the backup intact

Read these first; every other step depends on them.

1. **One writer per database.** Exactly one app process and one Litestream process per SQLite
   file, and one database per S3 path. Two containers (scaling, a second server, or a
   "zero-downtime" deploy that starts the new container before stopping the old one) corrupt
   the backup. Deploys therefore have a few seconds of downtime. That is fine for a prototype.
2. **Local disk only.** The SQLite file lives on the server's own disk (Docker volume or a
   directory), never on NFS, SMB, EFS or a mounted bucket.
3. **Restore before the app starts.** On a new server, restore from S3 *first*, then start the
   app. If the app starts first it creates an empty database, and Litestream begins a new
   backup lineage next to the old one. The Docker entrypoint does this for you.
4. **Never copy, move or delete `app.db`, `app.db-wal`, `app.db-shm` while the app runs.** To get
   a copy, restore one from S3 (§6).
5. **The bucket is private** and is not the same machine as the server.

---

## 2. Create the bucket and credentials

Use one bucket for all prototypes and one prefix (folder) per prototype:
`s3://concular-prototypes/<prototype-name>/app.db`.

### Hetzner Object Storage

1. Cloud Console → your project → **Object Storage** → **Create bucket**. Location e.g.
   `fsn1` (Falkenstein), visibility **private**. Name it e.g. `concular-prototypes`.
2. **Security → S3 credentials → Generate credentials**. Copy the access key and secret now;
   the secret is shown only once.
3. Values for the prototype:
   ```
   LITESTREAM_S3_BUCKET=concular-prototypes
   LITESTREAM_S3_PATH=<prototype-name>/app.db
   LITESTREAM_S3_ENDPOINT=https://fsn1.your-objectstorage.com
   LITESTREAM_S3_REGION=fsn1
   LITESTREAM_ACCESS_KEY_ID=...
   LITESTREAM_SECRET_ACCESS_KEY=...
   ```

Hetzner's S3 credentials can access **every bucket in the project**. Keep prototype backups
in their own Hetzner project, so a leaked key cannot touch anything else.

### AWS S3 (alternative, e.g. next to `concular_cdk`)

Bucket in `eu-central-1`, Block Public Access on, versioning on. Create an IAM user (or role)
per prototype that may only touch its prefix:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:ListBucket", "s3:GetBucketLocation"],
      "Resource": "arn:aws:s3:::concular-prototypes",
      "Condition": { "StringLike": { "s3:prefix": ["<prototype-name>/*"] } }
    },
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
      "Resource": "arn:aws:s3:::concular-prototypes/<prototype-name>/*"
    }
  ]
}
```

Then leave `LITESTREAM_S3_ENDPOINT` unset and set `LITESTREAM_S3_REGION=eu-central-1`.

---

## 3. Prepare the server

On a fresh Debian 12 / Ubuntu 24.04 server, as root or with `sudo`:

```bash
# Updates, firewall: SSH + HTTP(S) only
apt-get update && apt-get upgrade -y
apt-get install -y ufw
ufw allow OpenSSH && ufw allow 80/tcp && ufw allow 443/tcp && ufw enable

# Docker Engine + compose plugin (option A)
curl -fsSL https://get.docker.com | sh

# Caddy as HTTPS reverse proxy (automatic Let's Encrypt certificates)
apt-get install -y caddy
```

Point a DNS record (e.g. `my-prototype.proto.concular.de`) at the server, then add a site to
`/etc/caddy/Caddyfile` and reload:

```
my-prototype.proto.concular.de {
    reverse_proxy 127.0.0.1:3000
}
```

```bash
systemctl reload caddy
```

With Auth0 (`CONCORE_AUTH=auth0`), set `APP_BASE_URL=https://my-prototype.proto.concular.de`
and add `<APP_BASE_URL>/auth/callback` and `<APP_BASE_URL>` in the Auth0 application.

---

## 4. Option A: Docker (recommended)

What is in the repo:

| File | Role |
|---|---|
| `Dockerfile` | Builds the Next.js standalone server and adds the Litestream binary |
| `docker/litestream.yml` | Litestream config; values come from environment variables |
| `docker/entrypoint.sh` | Restores the database if the volume is empty, then runs `litestream replicate -exec "node server.js"` |
| `compose.yaml` | One container, a named volume for `/data`, port bound to `127.0.0.1` |

### Deploy

```bash
# On the server, one directory per prototype
mkdir -p /srv/prototypes && cd /srv/prototypes
git clone <repo-url> my-prototype && cd my-prototype

cp .env.example .env.production
nano .env.production       # Concore settings + the LITESTREAM_* values from §2
chmod 600 .env.production

docker compose up -d --build
docker compose logs -f app
```

A healthy start logs, in order:

```
[entrypoint] restoring /data/app.db from s3://concular-prototypes/my-prototype/app.db if needed
[entrypoint] starting the app under Litestream
... litestream ... replicating to ...
[db] SQLite ready at /data/app.db
```

Without `LITESTREAM_S3_BUCKET`, the entrypoint warns `running WITHOUT backup` and starts the app
alone.

### Several prototypes on one server

Repeat the deploy in another directory with its own `.env.production`, and change two things:

- `LITESTREAM_S3_PATH=<other-prototype>/app.db` (never share a path);
- the host port: `PROTOTYPE_PORT=3001 docker compose up -d --build`, plus a Caddy site pointing
  to `127.0.0.1:3001`.

### Update a prototype

```bash
cd /srv/prototypes/my-prototype
git pull
docker compose up -d --build     # stops the old container, then starts the new one
```

Migrations in `drizzle/` run when the new container starts. Litestream uploads the last
changes during shutdown; `stop_grace_period: 30s` in `compose.yaml` gives it time.

**Coolify / Dokploy:** fine to use, but turn off zero-downtime or rolling deploys for the
prototype, use a persistent volume for `/data`, and keep the replica count at 1 (rule 1).

### Check the backup

```bash
docker compose exec app litestream status            # local replication state
docker compose exec app litestream ltx /data/app.db  # backup files Litestream has written
```

You should also see objects under `<prototype-name>/app.db/` in the bucket.

### Restore drill (do this once per prototype, before you rely on it)

On a **test** deployment only: `-v` deletes the local database.

```bash
docker compose down -v           # removes the container AND the data volume
docker compose up -d             # entrypoint finds no database → restores it from S3
docker compose logs app | grep restor
```

Open the prototype: the notes you added before the drill must still be there.

---

## 5. Option B: without Docker (systemd + one Litestream for the server)

Use this when you prefer plain processes. Layout:

```
/srv/prototypes/<name>/app/       built standalone server (server.js, .next/, drizzle/)
/srv/prototypes/<name>/data/      app.db (+ -wal, -shm, .app.db-litestream)
/srv/prototypes/<name>/env        environment file
```

### 5.1 Node and a service user

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
apt-get install -y nodejs build-essential python3
useradd --system --home /srv/prototypes --shell /usr/sbin/nologin prototype
mkdir -p /srv/prototypes && chown prototype:prototype /srv/prototypes
```

### 5.2 Build and install a prototype

```bash
# As a normal user, in a checkout of the repo:
npm ci
npm run build
cp -r .next/static .next/standalone/.next/static
cp -r drizzle .next/standalone/drizzle

# Install it
NAME=my-prototype
sudo mkdir -p /srv/prototypes/$NAME/data
sudo rsync -a --delete .next/standalone/ /srv/prototypes/$NAME/app/
sudo chown -R prototype:prototype /srv/prototypes/$NAME
```

`/srv/prototypes/my-prototype/env` (owner root, mode 600). Concore settings as in
`.env.example`, plus:

```
PORT=3000
HOSTNAME=127.0.0.1
NODE_ENV=production
DATABASE_PATH=/srv/prototypes/my-prototype/data/app.db
```

### 5.3 A systemd unit for the apps

`/etc/systemd/system/prototype@.service` (`%i` is the prototype name):

```ini
[Unit]
Description=Prototype %i
After=network-online.target litestream.service
Wants=network-online.target

[Service]
User=prototype
Group=prototype
WorkingDirectory=/srv/prototypes/%i/app
EnvironmentFile=/srv/prototypes/%i/env
ExecStart=/usr/bin/node server.js
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```

Don't start it yet: Litestream comes first (rule 3).

### 5.4 Install Litestream

```bash
VERSION=0.5.18
ARCH=x86_64        # arm64 on Ampere (CAX) servers
curl -fsSLO https://github.com/benbjohnson/litestream/releases/download/v$VERSION/litestream-$VERSION-linux-$ARCH.deb
dpkg -i litestream-$VERSION-linux-$ARCH.deb
litestream version
```

The package installs `/usr/bin/litestream` and a `litestream.service` that runs
`litestream replicate` with `/etc/litestream.yml`.

### 5.5 Configure it: one config for every prototype on the server

`/etc/litestream.yml`. Directory replication picks up each prototype's `app.db`
automatically, including prototypes added later:

```yaml
dbs:
  - dir: /srv/prototypes
    pattern: "app.db"
    recursive: true
    watch: true          # new prototypes start replicating within seconds
    replica:
      url: s3://concular-prototypes/server-1
      endpoint: https://fsn1.your-objectstorage.com   # remove for AWS S3
      region: fsn1                                     # eu-central-1 for AWS S3

sync-interval: 10s

snapshot:
  interval: 24h
  retention: 168h        # point-in-time restore over the last 7 days

# Optional: a Healthchecks.io (or similar) URL, pinged only while all backups are healthy.
# heartbeat-url: https://hc-ping.com/<uuid>
```

Each database is backed up under its path relative to `dir`, e.g.
`/srv/prototypes/my-prototype/data/app.db` → `s3://concular-prototypes/server-1/my-prototype/data/app.db/`.

If you'd rather list prototypes explicitly (no surprises from stray `app.db` files), use one
entry per database instead of `dir`:

```yaml
dbs:
  - path: /srv/prototypes/my-prototype/data/app.db
    replica:
      url: s3://concular-prototypes/my-prototype/app.db
      endpoint: https://fsn1.your-objectstorage.com
      region: fsn1
```

Then every new prototype means editing this file and `systemctl restart litestream`.

**Credentials** go in `/etc/litestream.env` (owner root, mode 600), not in the YAML:

```
LITESTREAM_ACCESS_KEY_ID=...
LITESTREAM_SECRET_ACCESS_KEY=...
```

**Run Litestream as the app's user.** Litestream writes next to the database (WAL checkpoints,
the `.app.db-litestream` folder). Run as root, it would leave root-owned files the app cannot
write. `systemctl edit litestream` and add:

```ini
[Service]
User=prototype
Group=prototype
EnvironmentFile=/etc/litestream.env
```

```bash
systemctl daemon-reload
systemctl enable --now litestream
journalctl -u litestream -f
```

### 5.6 Restore (if a backup exists), then start the app

On a new server, or after losing the disk, restore each prototype **before** its first start:

```bash
sudo -u prototype env $(sudo cat /etc/litestream.env | xargs) \
  litestream restore -if-replica-exists \
  -o /srv/prototypes/my-prototype/data/app.db \
  "s3://concular-prototypes/server-1/my-prototype/data/app.db?endpoint=https://fsn1.your-objectstorage.com&region=fsn1"
```

`-if-replica-exists` makes it a no-op for a brand-new prototype. Then:

```bash
systemctl enable --now prototype@my-prototype
journalctl -u prototype@my-prototype -f      # expect: [db] SQLite ready at ...
litestream status                            # the new database is listed and replicating
```

### 5.7 Update a prototype

Build as in §5.2, then:

```bash
systemctl stop prototype@my-prototype
rsync -a --delete .next/standalone/ /srv/prototypes/my-prototype/app/
chown -R prototype:prototype /srv/prototypes/my-prototype/app
systemctl start prototype@my-prototype      # applies new migrations on start
```

Litestream keeps running throughout. It only watches the database, not the app.

---

## 6. Everyday operations

**Get a copy of a prototype's data** (to inspect it or use it locally). Restore from S3, never
copy the live file:

```bash
LITESTREAM_ACCESS_KEY_ID=... LITESTREAM_SECRET_ACCESS_KEY=... \
litestream restore -o ./data/app.db \
  "s3://concular-prototypes/my-prototype/app.db?endpoint=https://fsn1.your-objectstorage.com&region=fsn1"
```

Then `npm run dev` uses it (default `DATABASE_PATH=./data/app.db`), and `npm run db:studio`
browses it.

**Point-in-time restore** (e.g. undo a bad import from this morning):

```bash
# Docker: stop the app, restore next to the live file, swap, start
docker compose stop app
docker compose run --rm --entrypoint sh app -c '
  litestream restore -config /etc/litestream.yml -timestamp 2026-11-24T08:00:00Z -o /data/app.db.restored /data/app.db &&
  rm -rf /data/app.db /data/app.db-wal /data/app.db-shm /data/.app.db-litestream &&
  mv /data/app.db.restored /data/app.db'
docker compose start app
```

On systemd the same steps apply: `systemctl stop prototype@<name>`, `litestream restore
-timestamp … -o …restored`, swap the files as the `prototype` user, start again. Litestream
notices the replaced database and takes a fresh snapshot.

**Monitoring.** Set `LITESTREAM_HEARTBEAT_URL` (Docker) or `heartbeat-url` (systemd) to a
Healthchecks.io check. It is pinged only while every database syncs successfully, so an alert
means backups stopped. Also watch disk space: `df -h /var/lib/docker /srv`.

**Upgrading Litestream.** Docker: bump `LITESTREAM_VERSION` in the `Dockerfile` and redeploy.
systemd: install the new `.deb` and `systemctl restart litestream`. Read the release notes
first: 0.3 → 0.5 changed the backup format.

**Costs (rough, check current prices).** A Hetzner CX22 (~€4–5/month) runs several
low-traffic prototypes. Hetzner Object Storage has a monthly base price that includes a large
storage quota; AWS S3 costs cents for prototype-sized databases. With `sync-interval: 10s`
the number of uploads stays small.

---

## 7. Troubleshooting

| Symptom | Likely cause |
|---|---|
| `SQLITE_BUSY` / "database is locked" in the app log | A second process writes the same file (rule 1), or the volume is on a network file system (rule 2). |
| `attempt to write a readonly database` | Files in the data folder belong to another user. Docker: the volume must belong to uid 1000 (`node`). systemd: Litestream must run as `prototype` (§5.5). |
| Litestream: `SignatureDoesNotMatch` / `AccessDenied` | Wrong key/secret, wrong `endpoint`/`region`, or the IAM policy does not cover the prefix. |
| Litestream: `no matching backups found` on restore | Normal for a brand-new prototype. Otherwise check the bucket/path; with directory replication the path includes `data/app.db`. |
| Empty prototype after moving servers | The app started before the restore (rule 3). Stop it, delete the new `app.db*` files, restore, start. |
| `Error: cannot wait for exec process: exit status 143` when the container stops | Harmless: Node exits with 143 on SIGTERM and Litestream reports it. Litestream syncs before it stops. |
| `detected database behind replica` right after a restore | Harmless: Litestream catches up with the latest backup files and carries on. |
| Entrypoint exits with `LITESTREAM_S3_PATH must be set` | The bucket is set but the path isn't: every prototype needs its own path. |
